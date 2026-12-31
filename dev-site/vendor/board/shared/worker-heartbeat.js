// The Mac worker's heartbeat rules (issue #775), pure so the Pi, the Dev board and the tests share them. The worker POSTs a heartbeat every minute
// (worker/heartbeat.js -> POST /api/agent/worker/heartbeat); Life (the Pi, which keeps running when the Mac is down) stores it and checks it on its own timer.
//   silent  no heartbeat for SILENT_MS (the process or the Mac is down)
//   db-down alive, but the state database does not answer from the Mac (issue #783)
//   stuck   alive, but ONE job has run for STUCK_MS or more (the longest job is a job-search run; Jeremy 2026-12-20: 5 and 30 minutes)
// An alert fires once when the state turns bad, a reminder every REMIND_MS while it stays bad, and one when it recovers.
export const SILENT_MS = 5 * 60_000;
export const STUCK_MS = 30 * 60_000;
export const REMIND_MS = 2 * 3600_000;
export const CHECK_MS = 60_000;

// Issue #783: the state database's reachability as the worker saw it: 'ok', 'down' or 'none' (none configured on that machine). Anything else is dropped.
export const DB_STATES = ['ok', 'down', 'none'];
const num = (x) => (Number.isFinite(x) ? x : null);

// Issue #773: the keeper's report (worker/keeper.js) that rides the heartbeat: every list and string is capped, only known fields survive.
const txt = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
export function cleanKeeper(k) {
  if (!k || typeof k !== 'object' || Array.isArray(k)) return null;
  const list = (v, n) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').slice(0, n) : []);
  const sw = k.switches && typeof k.switches === 'object' ? k.switches : {};
  return {
    switches: { selfRestart: sw.selfRestart !== false, staleKill: sw.staleKill === true },
    behind: k.behind && typeof k.behind === 'object' && Number.isFinite(k.behind.files) ? { files: Math.max(0, Math.floor(k.behind.files)), pulled: k.behind.pulled === true } : null,
    restartedOn: typeof k.restartedOn === 'string' && /^[0-9a-f]{7,40}$/.test(k.restartedOn) ? k.restartedOn : null,
    mismatches: list(k.mismatches, 20).map((m) => ({ name: txt(m.name, 40), kind: txt(m.kind, 30), text: txt(m.text, 120) })).filter((m) => m.name && m.kind),
    stale: list(k.stale, 20).map((s) => ({ name: txt(s.name, 40), why: txt(s.why, 120), acted: s.acted === true })).filter((s) => s.name),
  };
}

// What Life keeps from a heartbeat: when it ARRIVED (Life's clock, never the Mac's) and the running job with how long it had run when the heartbeat was sent (the Mac's clock against itself,
// so a clock difference between the two machines does not matter; a negative duration, a clock jump, counts as 0).
export function cleanHeartbeat(body, receivedAt) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const at = num(body.at), since = num(body.busy?.since);
  const kind = typeof body.busy?.kind === 'string' ? body.busy.kind.slice(0, 60) : null;
  const busyMs = body.busy && typeof body.busy === 'object' && since !== null && at !== null ? Math.max(0, at - since) : null;
  return { receivedAt, busy: body.busy && typeof body.busy === 'object' ? { kind, ms: busyMs ?? 0 } : null, sha: typeof body.sha === 'string' ? body.sha.slice(0, 40) : null, ...(DB_STATES.includes(body.db) ? { db: body.db } : {}), ...(cleanKeeper(body.keeper) ? { keeper: cleanKeeper(body.keeper) } : {}) };
}

// `last` = { receivedAt, busy: { kind, ms } | null } (what cleanHeartbeat made) or null (never seen).
// The busy time keeps growing between heartbeats: it is the duration reported plus the time since that heartbeat arrived.
export function heartbeatState({ now, last }) {
  if (!last || !Number.isFinite(last.receivedAt)) return { state: 'unknown', ageMs: null, busyMs: null, kind: null };
  const ageMs = Math.max(0, now - last.receivedAt);
  if (ageMs >= SILENT_MS) return { state: 'silent', ageMs, busyMs: null, kind: null };
  const busyMs = last.busy ? last.busy.ms + ageMs : null;
  if (busyMs !== null && busyMs >= STUCK_MS) return { state: 'stuck', ageMs, busyMs, kind: last.busy?.kind || null };
  return { state: last.db === 'down' ? 'db-down' : 'ok', ageMs, busyMs, kind: last.busy?.kind || null };   // issue #783: alive, but the state database does not answer
}

// One check: the previous record { state: 'ok'|'silent'|'stuck', alertedAt } (null = nothing yet), the new state and the clock.
// Returns { action: 'alert' | 'remind' | 'recover' | null, next }. 'unknown' (no heartbeat ever) never alerts and keeps the previous record.
export function alertStep(prev, state, now) {
  if (state === 'unknown') return { action: null, next: prev };
  const was = prev?.state || 'ok';
  if (state === 'ok') return { action: was === 'ok' ? null : 'recover', next: { state: 'ok', alertedAt: null } };
  if (was !== state) return { action: 'alert', next: { state, alertedAt: now } };
  const at = Number.isFinite(prev?.alertedAt) ? prev.alertedAt : now;
  if (now - at >= REMIND_MS || now < at) return { action: 'remind', next: { state, alertedAt: now } };   // a clock that moved back counts as due, never as never
  return { action: null, next: { state, alertedAt: at } };
}

const mins = (ms) => Math.max(0, Math.floor(ms / 60000));
export const durationText = (min) => (min < 1 ? 'under a minute' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);

// Issue #773: the extra lines under the worker note: [{ tone, text }]. Mismatches and stale sessions per manager, "behind master", a restart that just happened. Pure.
export function keeperLines(k) {
  if (!k) return [];
  const out = [];
  for (const m of k.mismatches || []) out.push({ tone: m.kind === 'record-stale' ? '' : 'warn', text: `${m.name}: ${m.text}` });
  for (const s of k.stale || []) out.push({ tone: 'warn', text: `${s.name}: stale session (${s.why})${s.acted ? ', ended' : ', would end it (switch off)'}` });
  if (k.behind) out.push({ tone: 'warn', text: `Worker is behind master (${k.behind.files} loaded file${k.behind.files === 1 ? '' : 's'} changed)${k.behind.pulled ? k.switches?.selfRestart ? ', restarts when idle' : ', self-restart is off' : ', not pulled yet'}` });
  if (k.restartedOn) out.push({ tone: '', text: `Worker restarted on ${k.restartedOn.slice(0, 7)}` });
  return out;
}

// The Dev board's line (tone: '' | 'warn' | 'bad') and the text of each alert.
export function heartbeatLine(s) {
  if (!s || s.state === 'unknown') return { tone: 'warn', text: 'Worker: never seen' };
  const seen = `last seen ${durationText(mins(s.ageMs))} ago`;
  if (s.state === 'silent') return { tone: 'bad', text: `Worker silent: ${seen}` };
  if (s.state === 'db-down') return { tone: 'bad', text: `Worker ${seen}; state database unreachable` };
  if (s.state === 'stuck') return { tone: 'bad', text: `Worker stuck: ${s.kind || 'a job'} has run ${durationText(mins(s.busyMs))}` };
  return { tone: '', text: `Worker ${seen}` };
}
// The push for the same alert (issue #833): what is wrong and for how long, one short line.
export function alertPush(action, s) {
  const again = action === 'remind' ? ' (still)' : '';
  if (action === 'recover') return { title: 'The Mac worker is back', body: 'The heartbeat is flowing again.', url: '/dev', tag: 'worker-heartbeat' };
  if (s.state === 'silent') return { title: `The Mac worker is silent${again}`, body: `No heartbeat for ${durationText(mins(s.ageMs))}. Every manager timer is stalled.`, url: '/dev', tag: 'worker-heartbeat' };
  if (s.state === 'db-down') return { title: `The dev-state database is unreachable${again}`, body: 'The Mac worker is alive but cannot reach it. Nothing new starts.', url: '/dev', tag: 'worker-heartbeat' };
  return { title: `The Mac worker looks stuck${again}`, body: `${s.kind || 'A job'} has run for ${durationText(mins(s.busyMs))}.`, url: '/dev', tag: 'worker-heartbeat' };
}
export function alertText(action, s) {
  if (action === 'recover') return 'The Mac worker is back: heartbeat is flowing again.';
  const again = action === 'remind' ? ' (still)' : '';
  if (s.state === 'silent') return `The Mac worker is silent${again}: no heartbeat for ${durationText(mins(s.ageMs))}. Every manager timer is stalled until it is back.`;
  if (s.state === 'db-down') return `The dev-state database is unreachable${again}: the Mac worker is alive but cannot reach it. Nothing new starts until it answers.`;
  return `The Mac worker looks stuck${again}: ${s.kind || 'a job'} has run for ${durationText(mins(s.busyMs))}.`;
}
