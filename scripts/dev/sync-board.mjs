// Vendors jyau-life's Dev board into dev-site/vendor/board/ (issue GH-471, part 2 of epic #468). Rules: ts-code/__dev__/devloop/board.ts (run `npm run build` first).
//   node scripts/dev/sync-board.mjs [--ref <sha>] [--pr --confirmed-by-jeremy]
// Reads the local jyau-life clone (JYAU_LIFE_CLONE, default ~/Documents/jyau-life) with `git show <ref>:<path>`: no checkout, nothing written there. Default ref: its origin/master (as last fetched).
// Writes only files named in dev-site/board-files.json; FAILS when the import graph from public/dev/index.html differs from that list.
// --pr branches GH-<next>/yauj/v1 from origin/alpha in a temp worktree, commits, pushes and opens a PR. Only the manager passes --confirmed-by-jeremy, on Jeremy's say-so.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..')
const compiled = path.join(root, 'ts-output', '__dev__', 'devloop', 'board.js')
const TRAILERS = 'Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_019Cqy6mgc8jYu3eQgoSNKiq'

export function parseArgs(argv) {
  const o = { ref: null, pr: false, confirmed: false }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--ref') o.ref = argv[++i]
    else if (argv[i] === '--pr') o.pr = true
    else if (argv[i] === '--confirmed-by-jeremy') o.confirmed = true
    else throw new Error(`unknown argument ${argv[i]}`)
  }
  if (argv.includes('--ref') && !o.ref) throw new Error('--ref needs a value')
  if (o.pr && !o.confirmed) throw new Error('--pr is refused without --confirmed-by-jeremy (the manager passes it, on Jeremy\'s say-so)')
  return o
}

function writeVendor(b, { files, pin }, outRoot) {
  const dir = path.join(outRoot, b.VENDOR_DIR)
  fs.rmSync(dir, { recursive: true, force: true })
  for (const [f, text] of Object.entries(files)) {
    const dest = path.join(dir, f)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, text)
  }
  fs.writeFileSync(path.join(outRoot, b.PIN_FILE), `${JSON.stringify(pin, null, 2)}\n`)
}

function run() {
  let o
  try { o = parseArgs(process.argv.slice(2)) } catch (e) { console.error(`sync-board: ${e.message}`); process.exit(2) }
  if (!fs.existsSync(compiled)) { console.error('run `npm run build` first (the rules are compiled to ts-output/)'); process.exit(2) }
  const b = require(compiled)
  const clone = process.env.JYAU_LIFE_CLONE || path.join(os.homedir(), 'Documents', 'jyau-life')
  const git = (args, cwd = clone) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const list = JSON.parse(fs.readFileSync(path.join(root, b.LIST_FILE), 'utf8'))
  const commit = git(['rev-parse', '--verify', `${o.ref || 'origin/master'}^{commit}`]).trim()
  // matter-js is an npm package, not in git: read the built file from the clone's node_modules, after checking it is the version the lock file pins at the commit.
  const read = (f) => {
    if (!f.startsWith('node_modules/')) return git(['show', `${commit}:${f}`])
    const src = fs.readFileSync(path.join(clone, f), 'utf8')
    const v = b.matterVersionOk(JSON.parse(git(['show', `${commit}:package-lock.json`])), src)
    if (!v.ok) throw new Error(`${f} is ${v.file} but package-lock at ${commit.slice(0, 8)} pins ${v.lock}: run npm ci in the jyau-life clone`)
    return src
  }
  const graph = b.computeGraph(read)
  const d = b.diffList(graph, list)
  if (d.missing.length || d.extra.length) {
    console.error(`sync-board: the import graph at ${commit.slice(0, 8)} differs from ${b.LIST_FILE}; nothing written.`)
    if (d.missing.length) console.error(`  needed but not listed: ${d.missing.join(', ')}`)
    if (d.extra.length) console.error(`  listed but no longer imported: ${d.extra.join(', ')}`)
    console.error('  review the new files (publishing them is Jeremy\'s call), then update the list.')
    process.exit(1)
  }
  const built = b.buildVendor(list, read, commit)
  if (!o.pr) {
    writeVendor(b, built, root)
    console.log(`sync-board: vendored ${list.length} files at ${commit.slice(0, 8)} into ${b.VENDOR_DIR}`)
    return
  }
  const gh = (args, cwd = root) => execFileSync('gh', args, { cwd, encoding: 'utf8' })
  const g = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' })
  const repo = process.env.GITHUB_REPO || 'a2n-seattle/rms-app'
  g(['fetch', 'origin', 'alpha'], root)
  const next = Number(gh(['api', `repos/${repo}/issues?state=all&per_page=1&sort=created&direction=desc`, '--jq', '.[0].number']).trim()) + 1
  const branch = `GH-${next}/yauj/v1`
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'rms-board-sync-'))
  g(['worktree', 'add', wt, '-b', branch, 'origin/alpha'], root)
  try {
    writeVendor(b, built, wt)
    g(['add', b.VENDOR_DIR, b.PIN_FILE], wt)
    g(['commit', '-m', `Sync the dev board from jyau-life ${commit.slice(0, 8)}\n\n${TRAILERS}`], wt)
    g(['push', '-u', 'origin', branch], wt)
    const body = `Re-vendors the dev board from jyau-life at \`${commit}\` (${list.length} files, listed in \`dev-site/board-files.json\`).\n\n## Smoke checks\n- \`npm run build && npm run test:unit\` (the vendored hash test and the board contract test)\n\n## Merge class\nsignificant: vendored board code is not docs, a test, a skill or dev tooling.\n\n## Decisions Needed\nNone\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)`
    const url = gh(['pr', 'create', '--repo', repo, '--base', 'alpha', '--head', branch, '--title', `Sync the dev board from jyau-life ${commit.slice(0, 8)}`, '--body', body], wt).trim()
    console.log(url)
    if (!url.endsWith(`/${next}`)) console.error(`sync-board: the PR number differs from the branch name (${branch}); tell the manager`)
  } finally {
    g(['worktree', 'remove', '--force', wt], root)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) run()
