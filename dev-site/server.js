// The rms-app dev site (issue GH-470, part 1 of epic #468). Express on 127.0.0.1 only; serves the dev status record.
//   GET /                 the vendored board (dev-site/vendor/board/, synced from jyau-life, issue GH-471) with its assets under /dev, /assets, /shared, /vendor/matter-js;
//                         the placeholder page (the record as JSON) when nothing is vendored
//   GET /api/dev/status   the stored record (404 until one was stored)
//   PUT /api/dev/status   stores the record; needs `Authorization: Bearer <token>` (~/.claude/rms-dev-site.token, created on first start, mode 600)
// The record is also kept in ~/.claude/rms-dev-status.json. Port 2468, or RMS_DEV_SITE_PORT. Needs `npm run build` first (the normalizer is compiled to ts-output/).
'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const express = require('express')

const HOST = '127.0.0.1'
const DEFAULT_PORT = 2468
const CLAUDE_DIR = () => process.env.DEV_CLAUDE_DIR || path.join(os.homedir(), '.claude')
const tokenFile = (dir = CLAUDE_DIR()) => path.join(dir, 'rms-dev-site.token')
const statusFile = (dir = CLAUDE_DIR()) => path.join(dir, 'rms-dev-status.json')

function normalizer() {
  return require(path.join(__dirname, '..', 'ts-output', '__dev__', 'devloop', 'statusRecord.js')).normalizeStatus
}

/** Reads the token, or creates one (mode 600). Never prints it. */
function loadToken(file = tokenFile()) {
  try {
    const t = fs.readFileSync(file, 'utf8').trim()
    if (t) return t
  } catch { /* create it */ }
  const t = crypto.randomBytes(32).toString('hex')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${t}\n`, { mode: 0o600 })
  fs.chmodSync(file, 0o600)
  return t
}

const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

function readRecord(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

function writeRecord(file, record) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(record))
  fs.renameSync(tmp, file)
}

const VENDOR_DIR = path.join(__dirname, 'vendor', 'board')
// Life serves public/ at /, shared/ at /shared and the matter-js build at /vendor/matter-js; the vendored copy keeps those source paths.
const MOUNTS = [['/dev', 'public/dev'], ['/assets', 'public/assets'], ['/shared', 'shared'], ['/vendor/matter-js', 'node_modules/matter-js/build']]

/** A fixed-window limiter per client address (this site is local, so it only guards against a runaway page or script). */
function rateLimit({ limit = 600, windowMs = 60000, now = Date.now } = {}) {
  const hits = new Map()
  return (req, res, next) => {
    const t = now(), key = req.ip || 'local', h = hits.get(key)
    if (!h || t - h.start >= windowMs) {
      if (hits.size > 1000) hits.clear()
      hits.set(key, { start: t, n: 1 })
      return next()
    }
    if (++h.n > limit) return res.status(429).json({ error: 'too many requests' })
    next()
  }
}

const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])

function createApp({ token, file = statusFile(), normalize = normalizer(), vendorDir = VENDOR_DIR } = {}) {
  const secret = token || loadToken()
  const app = express()
  app.disable('x-powered-by')
  const limiter = rateLimit()
  app.use(limiter)
  const page = path.join(vendorDir, 'public', 'dev', 'index.html')
  const vendored = () => fs.existsSync(page)
  app.get('/', (req, res, next) => (vendored() ? res.sendFile(page) : next()))
  for (const [url, dir] of MOUNTS) {
    const serve = express.static(path.join(vendorDir, dir), { index: false })
    app.use(url, (req, res, next) => (vendored() ? serve(req, res, next) : next()))
  }
  app.get('/', (_req, res) => {
    const record = readRecord(file)
    res.type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>rms-app dev</title><body style="font-family:system-ui;margin:16px"><h1>rms-app dev status</h1><pre style="white-space:pre-wrap">${esc(JSON.stringify(record, null, 2))}</pre>`)
  })
  app.get('/api/dev/status', (_req, res) => {
    const record = readRecord(file)
    if (!record) return res.status(404).json({ error: 'no status stored yet' })
    res.json(record)
  })
  const auth = (req, res, next) => {
    const m = /^Bearer (.+)$/.exec(req.get('authorization') || '')
    if (!m || !same(m[1], secret)) return res.status(401).json({ error: 'unauthorized' })
    next()
  }
  app.put('/api/dev/status', auth, express.json({ limit: '1mb' }), (req, res) => {
    const record = normalize(req.body)
    if (!record) return res.status(400).json({ error: 'not a status record' })
    writeRecord(file, record)
    res.json({ ok: true })
  })
  // a bad JSON body or an oversize one: an answer, not a stack trace
  app.use((err, _req, res, _next) => res.status(err && err.status === 413 ? 413 : 400).json({ error: 'bad request' }))
  return app
}

function start({ port = Number(process.env.RMS_DEV_SITE_PORT) || DEFAULT_PORT, ...opts } = {}) {
  return createApp(opts).listen(port, HOST)
}

if (require.main === module) {
  const server = start()
  server.on('listening', () => console.log(`rms-app dev site on http://${HOST}:${server.address().port}`))
  server.on('error', (e) => { console.error(`dev site: ${e.message}`); process.exit(1) })
}

module.exports = { rateLimit, VENDOR_DIR, MOUNTS, HOST, DEFAULT_PORT, createApp, start, loadToken, tokenFile, statusFile }
