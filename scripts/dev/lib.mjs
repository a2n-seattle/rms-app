// Shared helpers of the dev manager scripts (issue GH-477). Needs `npm run build` first: the rules are TypeScript in ts-code/__dev__/devloop/.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

export const REPO = process.env.GITHUB_REPO || 'a2n-seattle/rms-app'
export const BASE = 'alpha'
export const CLAUDE_DIR = process.env.DEV_CLAUDE_DIR || path.join(os.homedir(), '.claude')
export const KILL_SWITCH = path.join(CLAUDE_DIR, 'auto-merge.off') // Jeremy's; this code never creates it
export const MARK = '<!-- auto-merge:v1'
const require = createRequire(import.meta.url)
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..')

export function rules() {
  const f = path.join(root, 'ts-output', '__dev__', 'devloop', 'rules.js')
  if (!fs.existsSync(f)) { console.error('run `npm run build` first (the rules are compiled to ts-output/)'); process.exit(2) }
  return require(f)
}

export function governorRules(name = 'governor', { exit = true } = {}) {
  const f = path.join(root, 'ts-output', '__dev__', 'devloop', `${name}.js`)
  if (!fs.existsSync(f)) {
    if (!exit) throw new Error('run `npm run build` first (the governor rules are compiled to ts-output/)')
    console.error('run `npm run build` first (the governor rules are compiled to ts-output/)'); process.exit(2)
  }
  return require(f)
}

export const gh = (args, opts = {}) => execFileSync('gh', args, { encoding: 'utf8', ...opts })
export const ghJson = (args) => JSON.parse(gh(args))

// The Life task of an issue (sync_key gh:<repo>#<N>), over the agent API. Without LIFE_URL and AGENT_TOKEN it only prints.
export async function lifeTask(n, state, line, env = process.env, fetchFn = fetch) {
  const msg = `rms-app #${n}: ${state}${line ? ` - ${line}` : ''}`
  if (!env.LIFE_URL || !env.AGENT_TOKEN) { console.log(`(no LIFE_URL/AGENT_TOKEN) ${msg}`); return false }
  const key = encodeURIComponent(`gh:${REPO}#${n}`)
  const res = await fetchFn(`${env.LIFE_URL.replace(/\/$/, '')}/api/agent/tasks/by-key/${key}`, {
    method: 'PUT', headers: { authorization: `Bearer ${env.AGENT_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ title: `rms-app #${n}`, status: state, comment: line || '' }),
  })
  return res.ok
}

// The issue a PR names: `Refs #N` (never `Closes`).
export const refsIssue = (body) => Number(/\bRefs\s+#(\d+)/i.exec(body || '')?.[1]) || null

// Best effort: fast-forward the main clone through jyau-life's sync-clone (issue GH-440). Never throws, never changes an exit code.
export function syncMainClone(pr, env = process.env, run = execFileSync) {
  const { parseSyncResult } = rules()
  const script = env.DEV_SYNC_CLONE || path.join(os.homedir(), 'Documents', 'jyau-life', 'scripts', 'sync-clone.mjs')
  try {
    if (!fs.existsSync(script)) throw new Error('sync-clone.mjs not found')
    const out = run('node', [script, '--manager', 'rms-app', '--pr', String(pr), '--json'], { encoding: 'utf8', timeout: 60000 })
    const r = parseSyncResult(out)
    console.log(`sync-clone: ${r.status}${r.reason ? ` (${r.reason})` : ''}`)
    return r
  } catch (e) {
    console.log(`sync-clone: skipped (${String(e.message || e).split('\n')[0]})`)
    return { status: 'skipped', reason: 'sync-clone failed' }
  }
}
