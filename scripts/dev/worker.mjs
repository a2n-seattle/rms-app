// The one adapter between the dev scripts and a worker (issue GH-460). The jyau-life Mac worker is the standard worker; nothing here requires it.
// Pure parts live in ts-code/__dev__/devloop/worker.ts (tested); this file only wires them to the real disk and process.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CLAUDE_DIR, governorRules } from './lib.mjs'

const w = () => governorRules('worker')
export const spoolDir = (env = process.env) => env.WORKER_SPOOL_DIR || path.join(CLAUDE_DIR, 'worker-spool')
export const devstatePath = (env = process.env) => env.RMS_DEVSTATE || path.join(os.homedir(), 'Documents', 'jyau-life', 'scripts', 'devstate.mjs')

/** Prints the final RESULT line and tells the worker (spool) when it is present. Never throws. */
export function report(step, issue, { pr, announceMs = null, why = '' } = {}) {
  const { resultLine, spoolFor, writeSpool } = w()
  console.log(resultLine(step, issue))
  try {
    const msg = spoolFor(step, pr, announceMs, why)
    if (msg) writeSpool(spoolDir(), msg)
  } catch { /* a missing worker is not an error */ }
}

export function switchState(env = process.env) {
  const { decideSwitch, answerOf } = w()
  const dev = devstatePath(env)
  return decideSwitch({
    devstate: fs.existsSync(dev) ? dev : null,
    ask: (d, name) => {
      try { execFileSync('node', [d, 'switch', 'test', name, '--down', 'fail'], { stdio: 'ignore', timeout: 20000 }); return 'on' } catch (e) { return answerOf(typeof e.status === 'number' ? e.status : null) }
    },
    fileExists: (name) => fs.existsSync(path.join(CLAUDE_DIR, name)),
  })
}
