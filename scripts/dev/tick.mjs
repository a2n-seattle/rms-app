// The manager's tick in ONE call (issue GH-428): one line, exit 0 only for WORK.
//   PAUSED | IDLE | WAITING <why> | DENIED <why> | WORK: build <N>
// An unreadable approved-issue list prints WORK: a failure here must never hide work.
import { execFileSync } from 'node:child_process'
import { REPO, rules } from './lib.mjs'
import { gather } from './governor.mjs'

export function approvedIssues(run = (args) => execFileSync('gh', args, { encoding: 'utf8' })) {
  try {
    const block = rules().BLOCK_LABELS
    const list = JSON.parse(run(['issue', 'list', '-R', REPO, '--state', 'open', '--label', 'approved', '--limit', '50', '--json', 'number,labels']))
    return list.filter((i) => !i.labels.some((l) => block.includes(l.name))).map((i) => i.number).sort((a, b) => a - b)
  } catch { return null }
}

export function tick(now = Date.now(), issues = approvedIssues()) {
  const { g, paused, pace, slots } = gather(now)
  return g.tickVerdict({ paused, issues, decide: (n) => g.canStart(n, { paused, pace, slots }) })
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const v = tick()
  console.log(v.line)
  process.exit(v.code)
}
