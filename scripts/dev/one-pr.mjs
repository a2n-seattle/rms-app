// One PR per issue (jyau-life #943; issue GH-430): before `gh pr create`, `node scripts/dev/one-pr.mjs <issue> [--pr <M>]`.
// Exit 0 = no other open or merged PR refs the issue; exit 1 = one does (it prints which): the work is a sub-issue of an epic, never a second PR. A revert PR is exempt.
import { REPO, ghJson, rules } from './lib.mjs'

const n = Number(process.argv[2])
const i = process.argv.indexOf('--pr')
const self = i > 0 ? Number(process.argv[i + 1]) : null
if (!n) { console.error('usage: one-pr.mjs <issue> [--pr <M>]'); process.exit(2) }
const prs = ghJson(['pr', 'list', '--repo', REPO, '--state', 'all', '--limit', '200', '--json', 'number,headRefName,body,state']).map((p) => ({ number: p.number, head: p.headRefName, body: p.body, state: p.state }))
const clash = rules().onePrConflicts(n, prs, self)
if (clash.length) { console.log(`issue #${n} already has PR ${clash.map((p) => `#${p.number} (${p.state})`).join(', ')}: one PR per issue; make the extra work a sub-issue`); process.exit(1) }
console.log(`issue #${n}: no other PR`)
