// The manager chat and login route (issue GH-472), kept out of server.js: POST /control/manager-chat {op: read|send|interrupt|login|login-code}.
// Mounted by dev-site/server.js and by worker/index.mjs. `auth` is the caller's bearer-token middleware; the logic is worker/control.js + managerControl.ts.
'use strict'
const express = require('express')

const WINDOW_MS = 1000
const MAX_PER_WINDOW = 5

/** At most MAX_PER_WINDOW requests per second in total (a local board is one user); the ops add their own 2 s rules. */
function limiter() {
  let start = 0, n = 0
  return (_req, res, next) => {
    const t = Date.now()
    if (t - start >= WINDOW_MS) { start = t; n = 0 }
    if (++n > MAX_PER_WINDOW) return res.status(429).json({ ok: false, message: 'Too many requests.' })
    next()
  }
}

function mount(app, { auth, control } = {}) {
  let real = control || null
  const get = () => (real = real || require('../worker/control.js').makeRealControl())
  app.post('/control/manager-chat', limiter(), auth, express.json({ limit: '16kb' }), async (req, res) => {
    try {
      const r = await get().handle(req.body)
      res.status(r.status).json(r.body)
    } catch {
      res.status(500).json({ ok: false, message: 'The manager control failed.' })
    }
  })
}

module.exports = { mount, limiter }
