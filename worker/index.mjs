// The rms-app dev worker (issue GH-472, part 3 of epic #468). ONE Node process, 127.0.0.1 only: `npm run dev-worker` (needs `npm run build` first).
//   - the loop: every minute it runs scripts/dev/tick.mjs, drains ~/.claude/worker-spool/ per the contract (docs/dev-loop-reference.md "Worker contract"),
//     and wakes the manager session (tmux `manager-rms-app`) when the tick says WORK.
//   - POST /control/manager-chat {op: read|send|interrupt|login|login-code}, bearer token = ~/.claude/rms-dev-site.token (read only, never printed).
// It stands down (exits with a message) when the jyau-life worker is present, and never runs auto-merge while ~/.claude/auto-merge-rms-app.off exists.
// It never creates or clears any .off/.on file. Not copied from jyau-life: Pi, TSA, VPN, BTS, jobs, the Postgres queue, Life.
import { execFile, execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { switchState, spoolDir } from '../scripts/dev/worker.mjs'
import { CLAUDE_DIR } from '../scripts/dev/lib.mjs'

const require = createRequire(import.meta.url)
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..')
const compiled = (n) => require(path.join(root, 'ts-output', '__dev__', 'devloop', `${n}.js`))
const HOST = '127.0.0.1'
const DEFAULT_PORT = 2469
const TICK_MS = 60_000
const MAX_RUN_MS = 22 * 60_000
const log = (line) => console.log(`${new Date().toISOString()} ${line}`)

export function launchdLoaded(label, run = (args) => execFileSync('launchctl', args, { stdio: 'ignore', timeout: 10_000 })) {
  try { run(['list', label]); return true } catch { return false }
}
export function ownerPid(dir = spoolDir()) {
  try { const n = Number(fs.readFileSync(path.join(dir, '.owner'), 'utf8').trim().split(/\s+/)[0]); return Number.isInteger(n) && n > 0 ? n : null } catch { return null }
}
const pidAlive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }

export function standDown() {
  const w = compiled('workerLoop')
  return w.standDownReason({ launchdLoaded: launchdLoaded(w.LIFE_WORKER_LABEL), ownerPid: ownerPid(), pidAlive })
}

/** Runs a dev script; resolves { code, out } and never rejects. */
function run(script, args, timeout = MAX_RUN_MS) {
  return new Promise((resolve) => {
    execFile('node', [path.join(root, 'scripts', 'dev', script), ...args], { cwd: root, timeout, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : null) : 0, out: String(stdout || '') })
    })
  })
}

async function drainSpool(w) {
  const dir = spoolDir()
  let names
  try { names = fs.readdirSync(dir) } catch { return }   // no directory = nothing to do
  for (const name of w.spoolFiles(names)) {
    const file = path.join(dir, name)
    let msg
    try { msg = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { try { fs.renameSync(file, `${file}.bad`) } catch { /* gone */ } continue }
    const act = w.spoolAction(msg, Date.now())
    if (act.kind === 'bad') { log(`spool ${name}: ${act.why}, set aside`); try { fs.renameSync(file, `${file}.bad`) } catch { /* gone */ } continue }
    if (act.kind === 'auto-merge') {
      if (!act.due) continue   // not yet: the file stays
      if (!w.mayAutoMerge(switchState())) { log(`auto-merge #${act.pr}: switch is off, not run`); continue }
      const r = await run('auto-merge.mjs', [String(act.pr)])
      log(`auto-merge #${act.pr}: ${JSON.stringify(w.lastResult(r.out))}`)
    } else {
      const r = await run('post-merge-check.mjs', [String(act.pr), '--wait-s', '1200'])
      const word = w.checkedWord(r.code)
      await run('auto-merge.mjs', ['--checked', String(act.pr), word], 60_000)
      log(`post-merge-check #${act.pr}: ${word}`)
    }
    try { fs.rmSync(file, { force: true }) } catch { /* the next pass handles it again (safe to run twice) */ }
  }
}

let lastWake = null
async function tickOnce(control) {
  const w = compiled('workerLoop')
  await drainSpool(w)
  const t = await run('tick.mjs', [], 5 * 60_000)
  const line = t.out.trim().split('\n').pop() || ''
  if (w.shouldWake({ code: t.code, line }, lastWake, Date.now())) {
    if ((await control.read()).body.loggedOut) { log(`tick: ${line}; manager is logged out, no wake`); return }
    const r = await control.send(w.WAKE_TEXT)
    log(`tick: ${line}; wake ${r.status}`)
    if (r.status === 200) lastWake = { line, at: Date.now() }
  }
}

function readToken() {
  try { return fs.readFileSync(path.join(CLAUDE_DIR, 'rms-dev-site.token'), 'utf8').trim() || null } catch { return null }
}

export async function main() {
  const why = standDown()
  if (why) { console.error(`rms-app dev worker: standing down: ${why}.`); process.exit(0) }
  const token = readToken()
  if (!token) { console.error('rms-app dev worker: ~/.claude/rms-dev-site.token is missing (start `npm run dev-site` once to create it).'); process.exit(1) }
  const express = require('express')
  const { mount } = require(path.join(root, 'dev-site', 'manager-routes.js'))
  const { makeRealControl } = require(path.join(root, 'worker', 'control.js'))
  const control = makeRealControl()
  const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y) }
  const auth = (req, res, next) => {
    const m = /^Bearer (.+)$/.exec(req.get('authorization') || '')
    if (!m || !same(m[1], token)) return res.status(401).json({ error: 'unauthorized' })
    next()
  }
  const app = express()
  app.disable('x-powered-by')
  mount(app, { auth, control })
  app.use((err, _req, res, _next) => res.status(err && err.status === 413 ? 413 : 400).json({ error: 'bad request' }))
  const port = Number(process.env.RMS_DEV_WORKER_PORT) || DEFAULT_PORT
  const server = app.listen(port, HOST)
  server.on('listening', () => log(`rms-app dev worker on http://${HOST}:${server.address().port}`))
  server.on('error', (e) => { console.error(`dev worker: ${e.message}`); process.exit(1) })
  let busy = false
  const loop = async () => {
    if (busy) return
    busy = true
    try { if (standDown()) { log('the jyau-life worker appeared: standing down'); process.exit(0) } await tickOnce(control) } catch (e) { log(`tick failed: ${String(e?.message || e).slice(0, 120)}`) } finally { busy = false }
  }
  loop()
  setInterval(loop, TICK_MS)
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) main()
