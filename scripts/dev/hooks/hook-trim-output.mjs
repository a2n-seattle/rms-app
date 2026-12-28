// PreToolUse hook for Bash (issue GH-429): `npm run build|test|test:unit|test:integ` print thousands of lines. The hook reroutes such a command through
// this file (`--run -- <command>`), which tees the FULL output to ~/.claude/ci-logs/ (older than 7 days deleted) and prints the failing names, the
// summary lines, the last 100 lines and the log path. The exit code is the command's own. Anything else is left alone; any failure here allows the command.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { governorRules } from '../lib.mjs'

const SELF = new URL(import.meta.url).pathname
const LOGS = path.join(process.env.DEV_CLAUDE_DIR || path.join(os.homedir(), '.claude'), 'ci-logs')

if (process.argv[2] === '--run') {
  const command = process.argv.slice(4).join(' ')
  fs.mkdirSync(LOGS, { recursive: true })
  for (const f of fs.readdirSync(LOGS)) { try { const p = path.join(LOGS, f); if (Date.now() - fs.statSync(p).mtimeMs > 7 * 86_400_000) fs.rmSync(p) } catch { /* ignore */ } }
  const r = spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  const log = path.join(LOGS, `${new Date().toISOString().replace(/[:.]/g, '-')}-${command.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}.log`)
  const out = `${r.stdout || ''}${r.stderr || ''}`
  fs.writeFileSync(log, out)
  process.stdout.write(governorRules('hooks', { exit: false }).trim(out, log, r.status ?? 1))
  process.exit(r.status ?? 1)
}

let text = ''
for await (const c of process.stdin) text += c
try {
  const answer = governorRules('hooks', { exit: false }).trimRewrite(JSON.parse(text), SELF)
  if (answer) process.stdout.write(JSON.stringify(answer))
} catch { /* leave the command alone */ }
