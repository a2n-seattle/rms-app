// PostToolUse hook, matcher `Edit|Write` (issue GH-429): `node --check` on an edited .js/.mjs file; a syntax error exits 2 so Claude sees it at once.
// Silent exit 0 for anything else or anything unreadable (type errors are left to `npm run build` and CI).
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

let text = ''
for await (const c of process.stdin) text += c
let file = null
try { file = JSON.parse(text)?.tool_input?.file_path } catch { /* not ours */ }
if (typeof file === 'string' && /\.m?js$/.test(file) && fs.existsSync(file)) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', timeout: 15_000 })
  if (r.status !== 0) { console.error(`Syntax error in ${file}:\n${(r.stderr || r.stdout || '').trim()}`); process.exit(2) }
}
