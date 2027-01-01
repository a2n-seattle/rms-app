// What needs Jeremy (issue #394): a pure list of "action items" derived from the Dev board's status record, plus the rules for when the page announces one.
// Used by GET /api/notifications (counts + items), Home / Dev board (banner) and Settings (switches). Later work (#410 push, #412) builds on actionItems() and the switches.
// An item: { key: 'kind:issue:state', kind, severity: 'red' | 'orange', issue, title }. The key changes when the state does, so a new appearance announces again.
export const KINDS = ['plan', 'question', 'pr', 'manual-test', 'needs-human', 'blocked-cycle', 'paused', 'failed-check'];
export const KIND_LABEL = { plan: 'A plan to review', question: 'A question waits on you', pr: 'A PR to merge', 'manual-test': 'Something to try', 'needs-human': 'Needs you', 'blocked-cycle': 'Blocked', paused: 'The pipeline is paused', 'failed-check': 'A check failed (rolled back)' };
export const KIND_SEVERITY = { plan: 'orange', question: 'red', pr: 'orange', 'manual-test': 'orange', 'needs-human': 'red', 'blocked-cycle': 'orange', paused: 'red', 'failed-check': 'red' };
export const PAUSE_ALERT_MS = 15 * 60_000;         // a pause alerts only after this long (issue #865)
export const ORANGE_BATCH_MS = 15 * 60_000;        // orange items are announced together, at most every 15 minutes

// status: a validated dev status record (modules/system/devloop.js validDevStatus) or null.
export function actionItems(status) {
  if (!status) return [];
  const out = [], seen = new Set(), repo = String(status.repo || 'jyau-life').toLowerCase();
  const add = (kind, issue, state, title) => { const key = `${repo}:${kind}:${issue}:${state}`; if (!seen.has(key)) { seen.add(key); out.push({ key, kind, severity: KIND_SEVERITY[kind], repo, manager: repo, issue, title: title || '' }); } };
  for (const i of status.issues || []) {
    const f = i.flags || [];
    if (f.includes('hold')) continue;
    if (f.includes('needs-info')) add('question', i.number, i.stage, i.title);
    if (f.includes('needs-human')) add('needs-human', i.number, i.stage, i.title);
    if (f.includes('rolled-back')) add('failed-check', i.number, i.stage, i.title);
    if (f.includes('blocked')) add('blocked-cycle', i.number, i.stage, i.title);
    if (i.stage === 'plan' && !f.includes('needs-info')) add('plan', i.number, i.stage, i.title);
    if (i.stage === 'pr' && i.pr) add('pr', i.number, `pr${i.pr.number}`, i.title);
  }
  for (const m of status.manualTests || []) add('manual-test', m.number, 'test', m.title);
  // Issue #865: a pause alerts only while approved work is really held up and after PAUSE_ALERT_MS; a record without the pause time keeps the old timing.
  if (status.paused) {
    const held = (status.issues || []).filter((/** @type {any} */ i) => i.stage === 'approved' && !(i.flags || []).length).length;
    const since = [status.machinePaused ? status.machineSince : null, status.repoPause?.since].filter(Number.isFinite).sort((a, b) => a - b)[0];
    const mins = Number.isFinite(since) && Number.isFinite(status.at) ? Math.floor((status.at - since) / 60_000) : null;
    if (held > 0 && (mins === null || mins * 60_000 >= PAUSE_ALERT_MS)) add('paused', 0, 'paused', `${status.pauseReason || 'The dev pipeline is paused'}${mins === null ? '' : ` for ${mins} min`}, ${held} approved issue${held === 1 ? '' : 's'} held`);
  }
  return out;
}
export const counts = (items) => ({ red: items.filter((x) => x.severity === 'red').length, orange: items.filter((x) => x.severity === 'orange').length });

// Which new items to banner now. prefs = { kinds: { plan: true, ... } (all off by default), announced: [keys], lastOrangeAt }; returns { show } (show = items to announce, red first; any hour: quiet hours are the device's own Focus).
export function toAnnounce(items, prefs, now = new Date()) {
  const on = prefs?.kinds || {}, done = new Set(prefs?.announced || []);
  const fresh = items.filter((x) => on[x.kind] === true && !done.has(x.key));
  const red = fresh.filter((x) => x.severity === 'red'), orange = fresh.filter((x) => x.severity === 'orange');
  const orangeDue = orange.length > 0 && now.getTime() - (prefs?.lastOrangeAt || 0) >= ORANGE_BATCH_MS;
  return { show: [...red, ...(orangeDue ? orange : [])] };
}
export const cut = (t, n = 80) => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1).trimEnd()}\u2026` : x; };
export const itemLine = (x) => `${x.issue ? `#${x.issue} ` : ''}${cut(x.title)}`.trim();
// Items grouped by manager, in first-seen order: [[manager, items]].
export const byManager = (items) => { const m = new Map(); for (const x of items) { const k = x.manager || x.repo || 'jyau-life'; (m.get(k) || m.set(k, []).get(k)).push(x); } return [...m]; };
// The banner line: always names the manager; several managers = one clause each ("jyau-life: 2 need you; the-col: A PR to merge").
export const bannerText = (show) => byManager(show).map(([m, xs]) => (xs.length === 1 ? `${m}: ${KIND_LABEL[xs[0].kind]} ${itemLine(xs[0])}`.trim() : `${m}: ${xs.length} need you`)).join('; ');
