#!/usr/bin/env node
// Auto-merge of a routine PR (issue GH-477, worker contract GH-460). A dry run unless the switch `auto-merge-rms-app.on` is on, stopped by `auto-merge-rms-app.off` (Jeremy's; this code never creates or clears it),
// a 5-minute veto window (comment `hold` or label `hold`), then `gh pr merge --squash --delete-branch`. ONLY branches GH-<N>/yauj/v<k> (the rules refuse every other author).
// The last line is always `RESULT {"step":...,"issue":N}`; with a worker present (spool folder exists) it also gets the next due time. See docs/dev-loop-reference.md "Worker contract".
//   node scripts/dev/auto-merge.mjs <pr> [--dry]
//   node scripts/dev/auto-merge.mjs --checked <pr> pass|fail|norun     (acknowledges the worker's post-merge result; exit 0, no GitHub call)
import { MARK, REPO, gh, ghJson, governorRules, refsIssue, rules } from './lib.mjs'
import { report, switchState } from './worker.mjs'

export const WINDOW_MIN = 5
const argv = process.argv.slice(2)
const { parseChecked, prArg, resultStep } = governorRules('worker')
const checked = parseChecked(argv) // before the plain PR number: `--checked 12 pass` must never read 12 as "the PR to merge"
if (checked) {
  if ('error' in checked) { console.error(checked.error); process.exit(2) }
  console.log(`post-merge check recorded: PR #${checked.pr} ${checked.word}`)
  process.exit(0)
}
const { decideMerge } = rules()
const pr = prArg(argv)
if (!pr) { console.error('usage: auto-merge.mjs <pr> [--dry] | --checked <pr> pass|fail|norun'); process.exit(2) }
const sw = switchState()
const dry = argv.includes('--dry') || sw.dry

const v = ghJson(['pr', 'view', String(pr), '--repo', REPO, '--json', 'state,headRefName,isDraft,mergeStateStatus,body,labels,files,comments,statusCheckRollup,headRefOid'])
const n = refsIssue(v.body)
const out = (action, why, opts = {}) => {
  console.log(JSON.stringify(why ? { pr, action, why } : { pr, action }))
  report(resultStep(action, why || []), n, { pr, ...opts })
  process.exit(0)
}
if (v.state !== 'OPEN') out('closed')
const checks = ghJson(['pr', 'checks', String(pr), '--repo', REPO, '--json', 'name,state'])
const issue = n ? ghJson(['issue', 'view', String(n), '--repo', REPO, '--json', 'number,labels']) : null
const d = decideMerge({
  head: v.headRefName, draft: v.isDraft, behind: v.mergeStateStatus === 'BEHIND', checks, files: v.files.map((f) => f.path), body: v.body,
  labels: v.labels.map((l) => l.name), issue: issue && { number: issue.number, labels: issue.labels.map((l) => l.name) }, killSwitch: sw.stopped,
})
if (sw.stopped) d.action = 'wait', d.why.push(sw.why)
if (d.action !== 'merge') out('wait', d.why)

const mine = v.comments.filter((c) => c.body.includes(MARK)).at(-1)
if (v.comments.some((c) => /^\s*hold\s*$/i.test(c.body))) out('wait', ['comment hold'])
if (!mine) {
  const now = Date.now()
  if (!dry) gh(['pr', 'comment', String(pr), '--repo', REPO, '--body', `Routine, green and verified: this merges in ${WINDOW_MIN} minutes. Comment \`hold\` (or add the label \`hold\`) to stop it.\n\n${MARK} at=${new Date(now).toISOString()} -->`])
  out(dry ? 'dry: would open the veto window' : 'veto window opened', null, { announceMs: now })
}
const at = Date.parse(/at=(\S+)/.exec(mine.body)?.[1] || '')
if (!(Date.now() - at >= WINDOW_MIN * 60000)) out('wait', ['veto window still open'], { announceMs: Number.isFinite(at) ? at : null })
if (dry) out('dry: would merge')
gh(['pr', 'merge', String(pr), '--repo', REPO, '--squash', '--delete-branch'])
out('merged', null, { why: `merged #${pr}` })
