// SessionStart hook, matchers startup|resume|clear|compact (issue GH-429): prints the manager's hard rules, the head of the work order and the tick line (at most 50 lines).
// Reads no secret; any failure prints nothing and exits 0.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { governorRules } from '../lib.mjs'

try {
  const claude = process.env.DEV_CLAUDE_DIR || path.join(os.homedir(), '.claude')
  let order = ''
  try { order = fs.readFileSync(path.join(claude, 'work-order.md'), 'utf8') } catch { /* none */ }
  const tick = spawnSync(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'tick.mjs')], { encoding: 'utf8', timeout: 30_000 })
  process.stdout.write(governorRules('hooks', { exit: false }).compactText(order, String(tick.stdout || '').trim()))
} catch { /* print nothing */ }
