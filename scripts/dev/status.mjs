#!/usr/bin/env node
// Gathers the dev status record from `gh` and the governor, stores it at ~/.claude/rms-dev-status.json and PUTs it to the dev site (issue GH-470).
//   node scripts/dev/status.mjs         the dev loop runs it on each tick; prints one line. Needs `npm run build` first.
// Never throws: a failed gather or a dev site that is not running leaves the old record. Exit 0 always (the old record is the fallback).
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { CLAUDE_DIR, REPO, gh } from './lib.mjs'
import { gather } from './governor.mjs'

const require = createRequire(import.meta.url)
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..')
const HOST = '127.0.0.1'
const url = () => `http://${HOST}:${Number(process.env.RMS_DEV_SITE_PORT) || 2468}/api/dev/status`

export function governorInput() {
  try {
    const { paused, pace, slots } = gather()
    return { paused, verdict: { allow: !paused && pace.ok, code: paused ? 'paused' : pace.code, reason: paused ? 'pause file is set' : pace.detail }, slots }
  } catch { return {} }
}

/** One run. Returns a line for the log. `ghx(args)` and `fetchFn` are injectable. */
export async function run({ ghx = (a) => JSON.parse(gh([...a, '--repo', REPO])), fetchFn = fetch, dir = CLAUDE_DIR, governor = governorInput(), now = Date.now() } = {}) {
  try {
    const { gatherStatus } = require(path.join(root, 'ts-output', '__dev__', 'devloop', 'statusGather.js'))
    const record = gatherStatus({ gh: ghx, governor, now })
    if (!record) return 'status: gather failed, old record kept'
    const file = path.join(dir, 'rms-dev-status.json')
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(record))
    fs.renameSync(tmp, file)
    let sent = 'not sent'
    try {
      const token = fs.readFileSync(path.join(dir, 'rms-dev-site.token'), 'utf8').trim()
      const res = await fetchFn(url(), { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(record), signal: AbortSignal.timeout(5000) })
      sent = res.ok ? 'sent' : `site answered ${res.status}`
    } catch { sent = 'dev site not reachable' }
    return `status: ${record.issues.length} issues, ${record.prs.length} PRs stored, ${sent}`
  } catch (e) {
    return `status: failed (${String(e?.message || e).split('\n')[0]}), old record kept`
  }
}

if (process.argv[1] && new URL(import.meta.url).pathname === path.resolve(process.argv[1])) console.log(await run())
