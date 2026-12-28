// PreToolUse hook, matcher `Agent|Bash` (issue GH-429). A `builder` launch is allowed only while the governor holds a slot for its issue
// (`governor.mjs can-start <N>` claims it); Claude never sets or clears Jeremy's `auto-merge.off`. Exit 0 allow, 2 block (reason on stderr).
// Only the builder launch fails closed; an unreadable payload or a missing build blocks nothing else.
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { governorRules } from '../lib.mjs'

const GOVERNOR = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'governor.mjs')

function slots() {
  const r = spawnSync(process.execPath, [GOVERNOR, 'slots'], { encoding: 'utf8', timeout: 30_000 })
  try { return r.status === 0 ? JSON.parse(r.stdout) : null } catch { return null }
}

let text = ''
for await (const c of process.stdin) text += c
let payload = null
try { payload = JSON.parse(text) } catch { /* not ours */ }
const builder = payload ? payload.tool_name === 'Agent' && payload.tool_input?.subagent_type === 'builder' : /"subagent_type"\s*:\s*"builder"/.test(text)
if (builder && !payload) { process.stderr.write('Blocked: the hook could not read its input (fail closed).\n'); process.exit(2) }
if (builder || /auto-merge\.off/.test(text)) {
  let r
  try { r = governorRules('hooks', { exit: false }).decideHook(payload, builder ? slots() : null) } catch { r = builder ? { block: true, reason: 'Blocked: the hook rules are not built (run `npm run build`), so the builder grant cannot be checked.' } : { block: false } }
  if (r.block) { process.stderr.write(`${r.reason}\n`); process.exit(2) }
}
