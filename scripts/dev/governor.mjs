// rms-app's own dev governor (issue GH-428). Rules: ts-code/__dev__/devloop/governor.ts (run `npm run build` first).
//   node scripts/dev/governor.mjs check              may a build start now? (pause file, then usage pace). Exit 0 yes, 1 no.
//   node scripts/dev/governor.mjs slots              { total, mine, others, ignored, free, macFree }
//   node scripts/dev/governor.mjs can-start <N> [--dry]   one decision; on `start` it claims the slot (not with --dry). Exit 0 start, 1 wait.
//   node scripts/dev/governor.mjs done [<N>]         releases issue N's slot (all own slots without N)
// It READS the shared ~/.claude/dev-grants.json (a missing or bad file = runs alone) and never writes it.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { governorRules } from './lib.mjs'

const CLAUDE = process.env.DEV_CLAUDE_DIR || path.join(os.homedir(), '.claude')
export const FILES = {
  pause: process.env.RMS_DEV_PAUSE_FILE || path.join(CLAUDE, 'rms-dev-loop.pause'),
  usage: process.env.USAGE_FILE || path.join(CLAUDE, 'jyau-usage.json'),
  grants: process.env.DEV_GRANTS_FILE || path.join(CLAUDE, 'dev-grants.json'),
  slots: process.env.RMS_DEV_SLOTS_FILE || path.join(CLAUDE, 'rms-dev', 'slots.json'),
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return null } }
const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined)

export function gather(now = Date.now(), files = FILES) {
  const g = governorRules()
  const paused = fs.existsSync(files.pause)
  const pace = g.paceDecision(readJson(files.usage), now)
  const slots = g.slotsView(readJson(files.slots), readJson(files.grants), now, { total: num(process.env.RMS_DEV_SLOTS), macBudget: num(process.env.DEV_BUILDER_BUDGET) })
  return { g, paused, pace, slots }
}

function save(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 1)}\n`)
  fs.renameSync(tmp, file)
}

export function main(argv, now = Date.now()) {
  const [cmd, ...rest] = argv
  const { g, paused, pace, slots } = gather(now)
  if (cmd === 'check') {
    const ok = !paused && pace.ok
    console.log(JSON.stringify({ allow: ok, code: paused ? 'paused' : pace.code, detail: paused ? 'pause file is set' : pace.detail }))
    return ok ? 0 : 1
  }
  if (cmd === 'slots') { console.log(JSON.stringify(slots)); return 0 }
  if (cmd === 'can-start') {
    const n = Number(rest.find((a) => /^\d+$/.test(a)))
    if (!n) { console.error('usage: governor.mjs can-start <N> [--dry]'); return 2 }
    const d = g.canStart(n, { paused, pace, slots })
    if (d.decision === 'start' && !rest.includes('--dry')) {
      const holders = Object.fromEntries(slots.mine.map((k) => [k, { at: now }]))
      holders[String(n)] = { at: now }
      save(FILES.slots, { holders })
    }
    console.log(JSON.stringify(d))
    return d.decision === 'start' ? 0 : 1
  }
  if (cmd === 'done') {
    const n = rest.find((a) => /^\d+$/.test(a))
    const holders = Object.fromEntries(slots.mine.filter((k) => n && k !== n).map((k) => [k, { at: now }]))
    save(FILES.slots, { holders })
    console.log(JSON.stringify({ released: n || 'all', mine: Object.keys(holders) }))
    return 0
  }
  console.error('usage: governor.mjs check | slots | can-start <N> [--dry] | done [<N>]')
  return 2
}

if (process.argv[1] && new URL(import.meta.url).pathname === path.resolve(process.argv[1])) process.exit(main(process.argv.slice(2)))
