#!/usr/bin/env node
// After a merge to alpha: watch backend-cd.yml (deploy, then test:integ) for the merge commit (issue GH-477).
//   node scripts/dev/post-merge-check.mjs <pr> [--after-revert] [--wait-s 1140]
// exit 0 = passed (the issue may be closed), 1 = failed (a revert PR is made and merged, the issue gets needs-human, an alert goes out; after a failed
// re-check of the revert: stop and tell Jeremy), 3 = COULD NOT RUN (never a revert). The revert undoes only the merged PR's own commit and is refused otherwise.
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, REPO, gh, ghJson, governorRules, lifeTask, refsIssue, rules, syncMainClone } from './lib.mjs'

const { needsRebuild, runState, postMergeAction, isThrottleOnly, revertScope, revertNames, postMergeComment, hasPostMergeMarker } = rules()
const { parseWaitS, prArg } = governorRules('worker')
const argv = process.argv.slice(2)
const pr = prArg(argv), afterRevert = argv.includes('--after-revert'), waitS = parseWaitS(argv) // default 1140 s: a deploy still running at the cap is could-not-run (exit 3, no revert)
if (!pr) { console.error('usage: post-merge-check.mjs <pr> [--after-revert] [--wait-s N]'); process.exit(2) }

const v = ghJson(['pr', 'view', String(pr), '--repo', REPO, '--json', 'mergeCommit,body,files,title'])
const sha = v.mergeCommit?.oid, n = refsIssue(v.body)
if (!sha) { console.log('PR is not merged'); process.exit(3) }
// Fast-forward the main clone first (best effort), and rebuild ts-output/ when the pull touched ts-code/ or package*.json. Never npm install.
{
  const sync = syncMainClone(pr)
  if (sync.status === 'pulled' && sync.from && sync.to) {
    try {
      const { execFileSync: ex } = await import('node:child_process')
      const clone = process.env.DEV_MAIN_CLONE || `${process.env.HOME}/Documents/rms-app`
      const files = ex('git', ['diff', '--name-only', `${sync.from}..${sync.to}`], { cwd: clone, encoding: 'utf8' }).split('\n').filter(Boolean)
      if (needsRebuild(files)) { ex('npm', ['run', 'build'], { cwd: clone, stdio: 'ignore' }); console.log('main clone rebuilt (ts-output/)') }
    } catch (e) { console.log(`main clone rebuild skipped (${String(e.message || e).split('\n')[0]})`) }
  }
}
const start = Date.now(), end = start + waitS * 1000
let state = 'pending', runId = null, attempt = 1
// One backend-cd.yml run for the merge commit -> pending | pass | fail | could-not-run. Once a re-run was started (attempt 2), a run still
// showing attempt 1 is stale (GitHub has not flipped it yet) and counts as pending.
const poll = async () => {
  state = 'pending'
  while (state === 'pending' && Date.now() < end) {
    const runs = ghJson(['run', 'list', '--repo', REPO, '--workflow', 'backend-cd.yml', '--branch', BASE, '--commit', sha, '--json', 'status,conclusion,databaseId,attempt', '--limit', '1'])
    state = runState(runs[0] || null)
    if (runs[0]) runId = runs[0].databaseId
    if (attempt > 1 && runs[0] && (runs[0].attempt || 1) < attempt) state = 'pending'
    if (!runs.length && state === 'could-not-run' && Date.now() < start + 120000) state = 'pending' // give GitHub two minutes to start the run
    if (state === 'pending') await sleep(30000)
  }
  if (state === 'pending') state = 'could-not-run'
}
await poll()
// GH-455: alpha's tables are 1 RCU / 1 WCU, so test:integ can fail only on a DynamoDB "provisioned throughput" error (not the merged change's fault).
// Best effort and at most ONCE per merged PR: if the failed integ log is throttle-only, re-run just the failed job and judge the re-run instead.
// Never for a deploy failure (isThrottleOnly is false without failing tests), never on the re-check of a revert, never when the run could not be checked.
// Any error while looking or re-running is swallowed: the original failure then stands and reverts as before.
if (state === 'fail' && !afterRevert && runId) {
  try {
    const log = gh(['run', 'view', String(runId), '--repo', REPO, '--log-failed'], { maxBuffer: 64 * 1024 * 1024 })
    if (isThrottleOnly(log)) {
      console.log(`test:integ failed only on a provisioned throughput error: re-running the failed job once (run ${runId})`)
      gh(['run', 'rerun', String(runId), '--repo', REPO, '--failed'])
      attempt = 2
      await sleep(20000)
      await poll()
    }
  } catch (e) { console.log(`throttle re-run skipped (${String(e.message || e).split('\n')[0]})`); if (attempt > 1) state = 'could-not-run' /* re-run started but unreadable: never revert on that */ }
}
const act = postMergeAction(state, afterRevert)
console.log(JSON.stringify({ pr, sha, state, action: act }))
// Once per merged PR: one marker comment with the verdict (nothing for could-not-run); a re-run finds the marker and posts nothing.
const target = String(n || pr)
const marker = postMergeComment(pr, sha, state)
if (marker && !hasPostMergeMarker(ghJson(['issue', 'view', target, '--repo', REPO, '--json', 'comments']).comments.map((c) => c.body), pr)) gh(['issue', 'comment', target, '--repo', REPO, '--body', marker])
const alert = async (text) => { if (n) await lifeTask(n, 'rolled-back', text); gh(['issue', 'comment', String(n || pr), '--repo', REPO, '--body', `${text}\n\n<!-- issue-progress:v1 -->`]) }

if (act === 'close') { if (n) await lifeTask(n, 'done', `PR #${pr} deployed and test:integ passed`); process.exit(0) }
if (act === 'tell-could-not-run') { if (n) await lifeTask(n, 'verifying', `PR #${pr}: the post-merge run could not be checked`); process.exit(3) }
if (act === 'stop-and-tell') { await alert(`Revert of #${pr} also failed backend-cd.yml. Stopped: needs a human.`); if (n) gh(['issue', 'edit', String(n), '--repo', REPO, '--add-label', 'needs-human']); process.exit(1) }

// revert: only the merged PR's own commit, on its own branch from alpha, merged by this script (the one standing exception to "Jeremy merges").
const { branch, title } = revertNames(pr)
const { execFileSync } = await import('node:child_process')
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' })
git('fetch', 'origin', BASE)
git('switch', '-C', branch, `origin/${BASE}`)
git('revert', '--no-edit', sha)
const touched = git('diff', '--name-only', `origin/${BASE}...HEAD`).split('\n').filter(Boolean)
const scope = revertScope(v.files.map((f) => f.path), touched)
if (!scope.ok) { await alert(`Could not revert #${pr} safely (files outside the PR: ${scope.extra.join(', ') || 'none touched'}). Needs a human.`); process.exit(1) }
git('push', 'origin', branch)
const body = `Reverts #${pr}: the post-merge deploy or integ test failed.\n\n## Smoke checks\n\n## Merge class\nroutine: restores the tree before #${pr}\n\n## Decisions Needed\nNone\n\nRefs #${n || pr}\n`
const url = gh(['pr', 'create', '--repo', REPO, '--base', BASE, '--head', branch, '--title', title, '--body', body]).trim()
gh(['pr', 'merge', url, '--repo', REPO, '--squash', '--delete-branch', '--admin'])
if (n) gh(['issue', 'edit', String(n), '--repo', REPO, '--add-label', 'needs-human'])
await alert(`#${pr} failed its post-merge deploy/integ run and was reverted (${url}). Re-check with: node scripts/dev/post-merge-check.mjs <revert pr> --after-revert`)
process.exit(1)
