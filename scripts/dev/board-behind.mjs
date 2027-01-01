// Prints how many jyau-life commits touched the vendored board files since the pin (issue GH-471). Files nothing, writes nothing.
//   node scripts/dev/board-behind.mjs      (needs `npm run build` first; JYAU_LIFE_CLONE, default ~/Documents/jyau-life; compares with its origin/master as last fetched)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..')
const compiled = path.join(root, 'ts-output', '__dev__', 'devloop', 'board.js')
if (!fs.existsSync(compiled)) { console.error('run `npm run build` first (the rules are compiled to ts-output/)'); process.exit(2) }
const b = require(compiled)
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')) } catch { return null } }
const pin = readJson(b.PIN_FILE)
const list = readJson(b.LIST_FILE)
let result = null
if (pin && list) {
  const clone = process.env.JYAU_LIFE_CLONE || path.join(os.homedir(), 'Documents', 'jyau-life')
  try { result = b.behindCount(pin, list, (args) => execFileSync('git', args, { cwd: clone, encoding: 'utf8' })) } catch (e) { console.log(`dev board: could not compare (${String(e.message).split('\n')[0]})`); process.exit(0) }
}
console.log(b.behindLine(pin, result))
