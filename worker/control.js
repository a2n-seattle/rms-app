// The real I/O behind the manager chat and login (issue GH-472): tmux via execFile (never a shell), the manager's session record and
// transcript under ~/.claude, the inbox. The logic is ts-output/__dev__/devloop/managerControl.js (tested with fakes).
'use strict'
const { execFile } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')

const CLAUDE_DIR = () => process.env.DEV_CLAUDE_DIR || path.join(os.homedir(), '.claude')
const MANAGER = 'rms-app'
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TAIL_BYTES = 2 * 1024 * 1024

const compiled = (name) => require(path.join(__dirname, '..', 'ts-output', '__dev__', 'devloop', `${name}.js`))

function tmux(args) {
  return new Promise((resolve, reject) => {
    execFile('tmux', args, { timeout: 10_000, encoding: 'utf8', env: { ...process.env, PATH: `${process.env.PATH || ''}:/opt/homebrew/bin:/usr/local/bin` } }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))))
  })
}

function sessionId(dir = CLAUDE_DIR()) {
  try {
    const id = fs.readFileSync(path.join(dir, 'dev-managers', `${MANAGER}.session`), 'utf8').trim()
    return ID_RE.test(id) ? id : null
  } catch { return null }
}

/** The last TAIL_BYTES of ~/.claude/projects/<any folder>/<id>.jsonl. The id is a UUID (checked), so it cannot climb out of the folder. */
function transcriptTail(id, dir = CLAUDE_DIR()) {
  if (!ID_RE.test(id)) return null
  const root = path.join(dir, 'projects')
  let folders
  try { folders = fs.readdirSync(root) } catch { return null }
  for (const f of folders) {
    const file = path.join(root, f, `${id}.jsonl`)
    try {
      const st = fs.statSync(file)
      const fd = fs.openSync(file, 'r')
      try {
        const len = Math.min(st.size, TAIL_BYTES)
        const buf = Buffer.alloc(len)
        fs.readSync(fd, buf, 0, len, st.size - len)
        return buf.toString('utf8')
      } finally { fs.closeSync(fd) }
    } catch { /* not in this folder */ }
  }
  return null
}

function writeInbox(text, dir = CLAUDE_DIR()) {
  try {
    const inbox = path.join(dir, 'manager-inbox')
    fs.mkdirSync(inbox, { recursive: true })
    const file = path.join(inbox, `${Date.now()}-rms-app-chat.json`)
    fs.writeFileSync(file, JSON.stringify({ from: 'dev-board', at: new Date().toISOString(), text }), { mode: 0o600 })
    return file
  } catch { return null }
}

function writeTemp(text) {
  const file = path.join(os.tmpdir(), `rms-dev-chat-${process.pid}-${crypto.randomBytes(6).toString('hex')}.txt`)
  fs.writeFileSync(file, text, { mode: 0o600 })
  return file
}

function makeRealControl(extra = {}) {
  return compiled('managerControl').createManagerControl({
    tmux,
    sessionId: () => sessionId(),
    transcriptTail: (id) => transcriptTail(id),
    writeInbox: (t) => writeInbox(t),
    removeFile: (p) => { try { fs.rmSync(p, { force: true }) } catch { /* gone */ } },
    writeTemp,
    log: (l) => console.log(l),
    ...extra,
  })
}

module.exports = { CLAUDE_DIR, tmux, sessionId, transcriptTail, writeInbox, writeTemp, makeRealControl, compiled }
