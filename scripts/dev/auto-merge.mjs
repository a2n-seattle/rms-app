#!/usr/bin/env node
// Auto-merge of a routine PR (issue GH-477). Same shape as jyau-life's: a dry run until ~/.claude/auto-merge.on exists, Jeremy's kill switch ~/.claude/auto-merge.off,
// a 5-minute veto window (comment `hold` or label `hold`), then `gh pr merge --squash --delete-branch`. ONLY branches GH-<N>/yauj/v<k> (the rules refuse every other author).
//   node scripts/dev/auto-merge.mjs <pr> [--dry]
import fs from 'node:fs'
import path from 'node:path'
import { CLAUDE_DIR, KILL_SWITCH, MARK, REPO, gh, ghJson, refsIssue, rules } from './lib.mjs'

export const WINDOW_MIN = 5
const { decideMerge } = rules()
const pr = Number(process.argv[2]), dry = process.argv.includes('--dry') || !fs.existsSync(path.join(CLAUDE_DIR, 'auto-merge.on'))
if (!pr) { console.error('usage: auto-merge.mjs <pr> [--dry]'); process.exit(2) }

const v = ghJson(['pr', 'view', String(pr), '--repo', REPO, '--json', 'headRefName,isDraft,mergeStateStatus,body,labels,files,comments,statusCheckRollup,headRefOid'])
const checks = ghJson(['pr', 'checks', String(pr), '--repo', REPO, '--json', 'name,state'])
const n = refsIssue(v.body)
const issue = n ? ghJson(['issue', 'view', String(n), '--repo', REPO, '--json', 'number,labels']) : null
const d = decideMerge({
  head: v.headRefName, draft: v.isDraft, behind: v.mergeStateStatus === 'BEHIND', checks, files: v.files.map((f) => f.path), body: v.body,
  labels: v.labels.map((l) => l.name), issue: issue && { number: issue.number, labels: issue.labels.map((l) => l.name) }, killSwitch: fs.existsSync(KILL_SWITCH),
})
if (d.action !== 'merge') { console.log(JSON.stringify({ pr, action: 'wait', why: d.why })); process.exit(0) }

const mine = v.comments.filter((c) => c.body.includes(MARK)).at(-1)
if (v.comments.some((c) => /^\s*hold\s*$/i.test(c.body))) { console.log(JSON.stringify({ pr, action: 'wait', why: ['comment hold'] })); process.exit(0) }
if (!mine) {
  if (!dry) gh(['pr', 'comment', String(pr), '--repo', REPO, '--body', `Routine, green and verified: this merges in ${WINDOW_MIN} minutes. Comment \`hold\` (or add the label \`hold\`) to stop it.\n\n${MARK} at=${new Date().toISOString()} -->`])
  console.log(JSON.stringify({ pr, action: dry ? 'dry: would open the veto window' : 'veto window opened' })); process.exit(0)
}
const at = Date.parse(/at=(\S+)/.exec(mine.body)?.[1] || '')
if (!(Date.now() - at >= WINDOW_MIN * 60000)) { console.log(JSON.stringify({ pr, action: 'wait', why: ['veto window still open'] })); process.exit(0) }
if (dry) { console.log(JSON.stringify({ pr, action: 'dry: would merge' })); process.exit(0) }
gh(['pr', 'merge', String(pr), '--repo', REPO, '--squash', '--delete-branch'])
console.log(JSON.stringify({ pr, action: 'merged' }))
