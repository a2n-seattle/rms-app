// The Dev board page (issue #386): draws the pushed records (GET /api/system/devboard) as a vertical pipeline, one pipe per repo, and the manager Start / Stop buttons.
// Layout and colour rules are pure and live in board.js. Balls are absolutely positioned by that layout, so physics can be added on top later.
import '../assets/scroll-fade-auto.js';
import { createPhysics, createTilt, tubePath } from './physics.js';
import { matterEngine } from './matter-engine.js';
import { watchNotifications } from '/assets/action-banner.js';
import { mountManagerPanel } from './manager-chat.js';
import { actionItems } from '/shared/action-items.js';
import { heartbeatLine, keeperLines } from '/shared/worker-heartbeat.js';
import { FIELDS, RANGES, DEFAULTS } from '/shared/slot-settings.js';
import { BALL, ROW_H, HEAD, hopperDoors, isWorking, statusText, chambersFor, orderRepos, groupBoard, funnelGeometry, SPARE_BALLS, tubeLayout, hopperState, ballState, boardStats, hoursText, reviewUrl, ballActions, plainText, prText, orderLabel, orderText, costText, repoReason, managerDecision, issueDecision, recentDecisions, moveItem, indexAtY, hashTarget, runButtons, governorButton, governorActions, slotsButton, slotsReading, processesLine, tasksLine, ghLimitLine, ghSyncButton, keeperHtml, fullLookupNote, fetchedText } from './board.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const get = async (u) => { const r = await fetch(u); if (r.status === 401) { location.href = '/login.html?next=/dev'; throw new Error('401'); } if (!r.ok) throw new Error(String(r.status)); return r.json(); };
const kv = (k, v, cls = '') => `<div class="kv"><span>${esc(k)}</span><b class="${cls}">${v == null ? 'n/a' : esc(v)}</b></div>`;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let data = null, mac = null, first = true, active = null;   // active: the repo shown on a phone (one pipe at a time)
// Physics (issue #386): balls roll in their chamber with the device tilt and slide along the tube; off with reduced motion or when matter-js did not load.
const physics = createPhysics({ makeEngine: window.Matter ? () => matterEngine(window.Matter) : null, reduced: reduced(), hidden: document.hidden });
const tilt = createTilt({ win: window, onGravity: (g) => physics.setGravity(g), onState: (s) => { const b = $('tilt'); if (b) b.hidden = s !== 'needs-permission'; } });
window.__devPhysics = physics;
const dropUntil = new Map();   // repo -> time until which its hopper shows the drop (the hopper is redrawn by every render, so the class is re-applied)
const seen = new Map();   // "repo#N" -> { stage } of the last render, to drop a ball that moved

function ballEl(repo, b, x, y, ctx, { rank = null } = {}) {
  const st = ballState(b, ctx), el = document.createElement('button'), working = isWorking(b, ctx);
  el.type = 'button'; el.className = `ball ${st.colour}${b.priority === 'high' ? ' p-high' : ''}${working ? ' working' : ''}`; if (working) el.dataset.working = '1'; if (b.stale) el.dataset.stale = '1'; el.style.left = `${x}px`; el.style.top = `${y}px`;
  el.dataset.repo = repo; el.dataset.n = b.number; el.dataset.stage = b.stage; el.dataset.colour = st.colour; el.dataset.reason = st.reason; if (rank) el.dataset.rank = rank;
  el.setAttribute('aria-label', `#${b.number} ${b.title}: ${st.reason}${orderText(b) ? `, ${orderText(b).toLowerCase()}` : ''}${working ? ', Claude is working on it' : ''}`);
  const ord = orderLabel(b); if (ord) el.dataset.order = ord;
  el.innerHTML = `#${b.number}${rank ? `<i class="rank">${rank}</i>` : ''}${ord ? `<i class="order" title="${esc(orderText(b))}">${ord}</i>` : ''}${b.flags?.length ? '<i class="flag"></i>' : ''}`;
  el.addEventListener('click', () => openBall(repo, b, st, ctx));
  const why = document.createElement('div'); why.className = 'reason'; why.style.left = `${x}px`; why.style.top = `${y + BALL}px`; why.textContent = st.reason;
  el.moveTo = (nx, ny) => { el.style.left = `${nx}px`; el.style.top = `${ny}px`; why.style.left = `${nx}px`; why.style.top = `${ny + BALL}px`; };
  return [el, why];
}
const postJson = async (url, body) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (r.status === 401) { location.href = '/login.html?next=/dev'; throw new Error('401'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `failed (${r.status})`); return j;
};
// An action is a worker request: queued here, run by the worker on the Mac mini; poll it until it is done (up to 90 s), then say what happened and redraw.
async function act(url, body, what) {
  const msg = $('msg'); msg.textContent = `${what}...`;
  try {
    const { id } = await postJson(url, body); let r = null;
    for (let i = 0; i < 45 && id; i++) { await new Promise((ok) => setTimeout(ok, i === 0 ? 800 : 2000)); r = await get(`/api/worker/requests/${id}`).catch(() => null); if (r && (r.status === 'done' || r.status === 'failed')) break; }
    if (r?.status === 'done') msg.textContent = `${r.result?.note || what}: done.`;
    else if (r?.status === 'failed') msg.textContent = `${what} refused: ${r.error || 'failed'}`;
    else msg.textContent = `${what}: queued, the worker has not answered yet (the Mac mini may be offline). It runs when the worker is back.`;
  } catch (e) { msg.textContent = `${what} failed: ${e.message}`; }
  await load({ fresh: true });
}
function confirmDialog(title, text, ok, fn, extraHtml = '') {   // extraHtml: optional controls (selects) inside the dialog; fn gets the dialog
  const dlg = $('mgr-dlg'), ex = $('mgr-extra'); $('mgr-title').textContent = title; $('mgr-text').textContent = text; $('mgr-ok').textContent = ok; dlg.returnValue = '';
  ex.innerHTML = extraHtml; ex.hidden = !extraHtml;
  dlg.onclose = () => { if (dlg.returnValue === 'ok') fn(dlg); }; dlg.showModal();
}
// Issue #851: the build-slot sizing. The dialog (the existing confirm dialog with number fields) shows the effective values, where each comes from and the live reading; Save posts only the fields that
// changed, "Reset to defaults" posts { reset: true }. The server and the worker check the ranges again. It never touches a running build.
function openSlots(t) {
  const st = (data?.pipes || []).map((p) => p.status).find((s) => s?.slots?.config); if (!st) return;
  const c = st.slots.config, src = st.slots.configSource || {};
  const row = (f) => `<label>${esc(f.label)} <input type="number" id="slots-${f.key}" data-key="${f.key}" value="${esc(c[f.key] ?? DEFAULTS[f.key])}" min="${RANGES[f.key][0]}" max="${RANGES[f.key][1]}" step="${f.step}" inputmode="decimal"> <small class="row-meta">${esc(f.hint)}; from ${esc(src[f.key] || 'default')}</small></label>`;
  const html = `<p class="pipe-note" data-slots-reading>${esc(slotsReading(st))}</p>${FIELDS.map(row).join('')}<label><input type="checkbox" id="slots-reset"> Reset all to the defaults (${FIELDS.map((f) => DEFAULTS[f.key]).join(' / ')})</label>`;
  confirmDialog('Build slots', 'How many builders may run at once is sized from the RAM and cores the Mac has free. A running build is never touched; a Fewest slots above 1 is a hard minimum (memory pressure and swap do not lower it); with 1 the memory-pressure gate and the floor of one stay as they are.', 'Save', (dlg) => {
    if (dlg.querySelector('#slots-reset').checked) return act('/api/dev/slots', { reset: true }, 'Resetting the slot sizing');
    const settings = {}; for (const f of FIELDS) { const v = Number(dlg.querySelector(`#slots-${f.key}`).value); if (Number.isFinite(v) && v !== (c[f.key] ?? DEFAULTS[f.key])) settings[f.key] = v; }
    if (!Object.keys(settings).length) return;
    t.disabled = true; act('/api/dev/slots', { settings }, 'Saving the slot sizing');
  }, html);
}
// Issue #536 (Dev board B): the pause switches and the usage override. Same road as unsafe mode: page -> Life route -> worker request -> a file on the Mac. Pausing is one tap, resuming and the
// override ask first. The record (not the page) says what is on; a record older than 10 minutes disables the switches (the page could not confirm a flip).
const DAY = 86400000;
export const ageOf = (since, now = Date.now()) => { if (!since) return ''; const h = Math.floor((now - since) / 3600000), m = Math.floor((now - since) / 60000); return m < 1 ? ' (just now)' : m < 60 ? ` (${m} min ago)` : h < 48 ? ` (${h} h ago)` : ` (${Math.round(h / 24)} days ago)`; };
export function controlsHtml(pipe, now = Date.now()) {
  const st = pipe?.status; if (!st) return '';
  const old = now - st.at >= 10 * 60000, dis = old ? ' disabled title="status is old"' : '', paused = st.machinePaused === true, ov = st.override;
  const until = ov ? new Date(ov.until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  return (paused ? `<div class="warnbox pause-banner" role="status"><b>All managers are paused.</b> Paused from the Dev board or by hand${esc(ageOf(st.machineSince, now))}; no builder starts until you resume.</div>` : '')
    + (!ov && st.overrideNote ? `<div class="pipe-note warn" data-override-note>The usage override file does not apply: ${esc(st.overrideNote)}.</div>` : '')
    + `<div class="filterbar"><button type="button" class="${paused ? '' : 'secondary'} pause-all" aria-pressed="${paused}"${dis}>${paused ? 'Resume all' : 'Pause all: OFF'}</button>`
    + `<button type="button" class="${ov ? '' : 'secondary'} usage-override" aria-pressed="${Boolean(ov)}"${dis}>${ov ? `Usage override: ${esc(ov.target)}% until ${esc(until)}` : 'Usage override: OFF'}</button>${governorButton(st, dis, esc)}${slotsButton(st, dis)}${ghSyncButton(st, dis)}${old ? '<span class="pipe-note warn">status is old</span>' : ''}</div>${governorActions(st, esc)}${processesLine(st) ? `<div class="kv" data-processes><span>Processes</span><b class="${st.processes.strays ? 'warn' : ''}">${esc(processesLine(st))}</b></div>` : ''}${(() => { const g = ghLimitLine(st, now); return g ? `<div class="kv" data-gh-limit><span>GitHub</span><b class="${g.tone}">${esc(g.text)}</b></div>` : ''; })()}`;
}
// Issue #539 (Dev page E): the per-repo autostart pill (writes the Mac's ~/.claude/repos.local.conf; it does not start or stop the manager) and the issues indicator with Enable issues. The record
// (not the page) says what is on; an old record disables them, an unknown value (null / absent) shows nothing.
export function repoSetupHtml(p, now = Date.now()) {
  const st = p?.status, repo = esc(p?.repo); if (!st) return '';
  const old = now - (st.at || 0) >= 10 * 60000, dis = old ? ' disabled title="status is old"' : '';
  const au = typeof st.autostart === 'boolean' ? `<button type="button" class="${st.autostart ? '' : 'secondary'} repo-autostart" data-repo="${repo}" aria-pressed="${st.autostart}"${dis}>Autostart: ${st.autostart ? 'ON' : 'OFF'}</button>` : '';
  const iss = st.hasIssues === false ? `<span class="pipe-note warn repo-issues-note">GitHub issues are disabled</span><button type="button" class="repo-enable-issues" data-repo="${repo}" data-private="${st.isPrivate === true}"${dis}>Enable issues</button>` : '';
  return au + iss;
}
export function repoPauseHtml(p, now = Date.now()) {   // { banner, button }
  const rp = p?.status?.repoPause, old = now - (p?.status?.at || 0) >= 10 * 60000, repo = esc(p?.repo);
  return { banner: rp ? `<div class="warnbox pause-banner" role="status"><b>${repo} is paused.</b> ${esc(rp.reason)}${esc(ageOf(rp.since, now))}</div>` : '',
    button: `<button type="button" class="${rp ? '' : 'secondary'} repo-pause" data-repo="${repo}" aria-pressed="${Boolean(rp)}"${old ? ' disabled title="status is old"' : ''}>${rp ? `Resume ${repo}` : `Pause ${repo}: OFF`}</button>` };
}
$('controls').addEventListener('click', (e) => {
  const t = e.target.closest('button'); if (!t || t.disabled) return;
  if (t.classList.contains('pause-all')) {
    if (t.getAttribute('aria-pressed') !== 'true') { t.disabled = true; return act('/api/dev/pause', { on: true }, 'Pausing all managers'); }
    return confirmDialog('Resume all managers?', 'Removes the machine-wide pause file (~/.claude/dev-loop.pause). Builders start again within a minute, for every repo, and anything else that honours that file resumes too (the Local review, for one).', 'Resume', () => { t.disabled = true; act('/api/dev/pause', { on: false, confirm: true }, 'Resuming all managers'); });
  }
  if (t.classList.contains('governor-power')) {
    if (t.getAttribute('aria-pressed') === 'true') { t.disabled = true; return act('/api/dev/governor-power', { on: false }, 'Governor: wake only'); }
    return confirmDialog('Let the governor start managers?', 'When approved work waits and its manager is down (and no stop file exists), the governor starts that manager as well as waking running ones. It never touches a stop file and does not stop idle managers. Every action is listed on this page.', 'Turn on', () => { t.disabled = true; act('/api/dev/governor-power', { on: true, confirm: true }, 'Governor: wake + start'); });
  }
  if (t.classList.contains('slots-edit')) return openSlots(t);
  if (t.classList.contains('gh-sync')) { t.disabled = true; return act('/api/dev/gh-sync', {}, 'Syncing GitHub'); }   // issue #880: a second tap while one runs is ignored by the worker
  if (t.classList.contains('usage-override')) {
    if (t.getAttribute('aria-pressed') === 'true') return confirmDialog('Turn off the usage override?', 'The weekly allowance goes back to the normal hourly pace.', 'Turn off', () => { t.disabled = true; act('/api/dev/usage-override', { clear: true }, 'Turning the usage override off'); });
    const sel = (id, label, opts) => `<label>${label} <select id="${id}" aria-label="${label}">${opts}</select></label>`;
    confirmDialog('Turn on the usage override?', 'For this week only, the allowance is compressed so builds can use the week up to the target before it resets (an hour or more of pace at once; your own sessions count too). The 5-hour session line and the 100% weekly cap still apply. It ends by itself.', 'Turn on',
      (dlg) => { const days = dlg.querySelector('#ov-days').value; t.disabled = true; act('/api/dev/usage-override', { confirm: true, target: Number(dlg.querySelector('#ov-target').value), ...(days ? { days: Number(days) } : {}) }, 'Turning the usage override on'); },
      sel('ov-target', 'Target', '<option value="90">90%</option><option value="95">95%</option><option value="97" selected>97%</option><option value="100">100%</option>') + sel('ov-days', 'Length', '<option value="">Until the week resets</option><option value="1">1 day</option><option value="3">3 days</option>'));
  }
});
// Issue #427 / #489: UNSAFE MODE per pipeline. The switch lives on the Mac (a file the worker makes or removes, named per repo); each record's `unsafe` says if it is on and `killSwitch`
// whether Jeremy's .off exists (the button is then disabled). Full pipelines only (a poc repo has no PRs, so it has no button): `mergeControl` is the one place that decides.
// Issue #757: approved issues that sit in no work-order file (the governor grants them only after every listed one). A warning, not an error.
// Issue #844: closed issues still listed in the work order (the next `prune-order` removes them). Keys are `repo#N`; the board's own repo shows `#N`.
export function closedBanner(p) {
  const k = Array.isArray(p?.status?.closedInOrder) ? p.status.closedInOrder.filter((x) => typeof x === 'string' && /^[A-Za-z][\w.-]{0,60}#\d{1,6}$/.test(x)) : [];
  const own = String(p?.status?.repo || '');
  return k.length ? `<div class="warnbox closed-order-banner" role="status"><b>Closed but still in the order:</b> ${k.map((x) => esc(own && x.startsWith(`${own}#`) ? x.slice(own.length) : x)).join(' ')}. The next prune removes them.</div>` : '';
}
export function unlistedBanner(p) {
  const u = Array.isArray(p?.status?.unlisted) ? p.status.unlisted.filter((n) => Number.isInteger(n) && n > 0) : [];
  return u.length ? `<div class="warnbox unlisted-banner" role="status"><b>Not in the work order:</b> ${u.map((n) => `#${n}`).join(' ')}. They build only after every listed issue; the manager appends them to the end when you approve.</div>` : '';
}
// Issue #850 (c of #846): the build slots `decide` handed out (a why line per slot) and the order entries it skipped (a warnbox). Nothing while the switch is off.
const SKIP_TEXT = { 'stop-file': 'its manager is stopped (stop file)', 'wake-only': 'its manager is down and the governor only wakes managers', overlap: 'it overlaps', 'not-startable': 'it is approved but not startable now (a flag, an open PR or an overlapping plan)', other: 'its manager cannot be started' };
export function slotLines(p, now = Date.now()) {
  const s = p?.status?.slotAssign; if (!s) return '';
  if (s.unreadable) return '<div class="warnbox slot-skip" role="status"><b>Build slots:</b> the assignment cannot be read, so nothing new starts.</div>';
  // issue #888: a slot whose issue is not building yet (why `startable, order N` / `resume ...`) says how long it has waited for its builder
  const notStarted = (a) => /^(startable|resume)/.test(a.why || '') && a.since;
  const rows = (s.assignments || []).map((a) => `<div class="kv" data-slot="${a.slot}"><span>Slot ${a.slot}</span><b>#${a.issue}${a.why ? ` <small class="row-meta">${notStarted(a) ? `since ${esc(new Date(a.since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))}, idle ${Math.max(0, Math.floor((now - a.since) / 60000))} min` : `${esc(a.why)}${esc(ageOf(a.since, now).replace(' ago', ''))}`}</small>` : ''}</b></div>`);
  const skips = (s.skipped || []).map((k) => `<div class="warnbox slot-skip" role="status"><b>${esc(p.repo)}#${k.issue}:</b> ${esc(k.code === 'overlap' && k.n ? `it overlaps #${k.n} (it keeps its place in the order)` : (SKIP_TEXT[k.code] || SKIP_TEXT.other))}, skipped.</div>`);
  return rows.join('') + skips.join('');
}
export function mergeControl(p) {
  if (!p) return '';
  const pause = { ...repoPauseHtml(p) }; pause.banner = (pause.banner || '') + unlistedBanner(p) + closedBanner(p) + slotLines(p);
  const q = groupBoard(p.status, p.mode).chambers.approved || [];
  const setup = repoSetupHtml(p), ord = q.length > 1 ? `<button type="button" class="secondary order-open" data-repo="${esc(p.repo)}">Reorder queue</button>` : '';
  if (p.mode === 'poc') return `${pause.banner}<div class="filterbar">${pause.button}${setup}${ord}</div>`;   // issue #536: every repo with a manager gets its pause pill; a poc repo has no PRs, so no unsafe mode
  const on = p.status.unsafe === true, off = p.status.killSwitch === true, repo = esc(p.repo);
  return pause.banner + (on && !off ? '<div class="warnbox unsafe-banner" role="status"><b>Unsafe mode is ON.</b> Verified PRs auto-merge after a 5-minute veto window, significant ones too (the class and the mechanical floor are ignored).</div>' : '')
    + `<div class="filterbar"><button type="button" class="${on ? '' : 'secondary'} unsafe-toggle" data-repo="${repo}" aria-pressed="${on}"${off ? ' disabled' : ''}>${off ? 'Auto-merge off (kill switch)' : `Unsafe mode: ${on ? 'ON' : 'OFF'}`}</button>${pause.button}${setup}${ord}</div>`;
}
// Issue #538: the work-order sheet. The list starts as the repo's approved queue (rank order); a handle moves a row by pointer (touch too) or ArrowUp / ArrowDown; Save posts the new order (no confirm: it is
// reversible and only reorders) and the board redraws from the refreshed record.
let orderRepo = null, orderStart = [];
// Issue #895: the reason the placement rule gave a newly approved issue, shown small under its title (empty when Jeremy or the manager ordered it)
/**
 * @param {any} status
 * @param {number} n
 * @returns {string}
 */
const placedNote = (status, n) => { const r = status?.placed?.[n]; return typeof r === 'string' && r.startsWith('placed by rule: ') ? ` <span class="pipe-note">${esc(r)}</span>` : ''; };
const orderNums = () => [...$('order-list').children].map((li) => Number(li.dataset.n));
function openOrder(repo) {
  const p = (data?.pipes || []).find((x) => x.repo === repo), q = p ? groupBoard(p.status, p.mode).chambers.approved || [] : []; if (q.length < 2) return;
  orderRepo = repo; orderStart = q.map((b) => b.number); $('order-title').textContent = `Work order: ${repo}`;
  $('order-list').innerHTML = q.map((b) => `<li data-n="${b.number}"><button type="button" class="grip" aria-label="Move #${b.number}">&#8942;&#8942;</button><span class="sl-text">#${b.number} ${esc(b.title)}${placedNote(p.status, b.number)}</span></li>`).join('');
  $('order-save').disabled = true; $('order-dlg').showModal();
}
const orderChanged = () => { $('order-save').disabled = orderNums().join() === orderStart.join(); };
function placeRow(li, to) {   // move the row to index `to` in the DOM, keeping focus
  const rows = [...$('order-list').children], from = rows.indexOf(li), next = moveItem(rows, from, to); if (next.indexOf(li) === from) return;
  $('order-list').append(...next); li.querySelector('.grip').focus(); orderChanged();
}
$('order-list').addEventListener('pointerdown', (e) => {
  const g = e.target.closest('.grip'); if (!g) return; e.preventDefault();
  const li = g.closest('li'); li.classList.add('dragging');   // window listeners: re-inserting the row in the list drops a pointer capture
  const move = (ev) => { const rows = [...$('order-list').children], others = rows.filter((r) => r !== li), mids = others.map((r) => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; }); placeRow(li, indexAtY(mids, ev.clientY)); };
  const end = () => { li.classList.remove('dragging'); removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); };
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
});
$('order-list').addEventListener('keydown', (e) => {
  const g = e.target.closest('.grip'); if (!g || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return; e.preventDefault();
  const li = g.closest('li'), i = [...$('order-list').children].indexOf(li); placeRow(li, i + (e.key === 'ArrowUp' ? -1 : 1));
});
$('order-cancel').addEventListener('click', () => $('order-dlg').close());
$('order-save').addEventListener('click', () => { const repo = orderRepo, numbers = orderNums(); $('order-dlg').close(); act('/api/dev/workorder', { repo, numbers }, `Saving the work order of ${repo}`); });
$('boxes').addEventListener('click', (e) => {
  const ob = e.target.closest('.order-open'); if (ob && !ob.disabled) return openOrder(ob.dataset.repo);
  const au = e.target.closest('.repo-autostart');
  if (au && !au.disabled) {
    const repo = au.dataset.repo, on = au.getAttribute('aria-pressed') !== 'true';
    return confirmDialog(`${on ? 'Start' : 'Do not start'} ${repo}'s manager at login?`, on ? `The Mac mini worker will start ${repo}'s dev manager when it logs in (unless its stop file exists). It is saved in ~/.claude/repos.local.conf on the Mac; the manager is not started now, use its Start button for that.` : `The Mac mini worker will no longer start ${repo}'s dev manager at login. A manager that is running keeps running.`, on ? 'Turn on' : 'Turn off', () => { au.disabled = true; act('/api/dev/autostart', { repo, on, confirm: true }, `Setting autostart ${on ? 'on' : 'off'} for ${repo}`); });
  }
  const ei = e.target.closest('.repo-enable-issues');
  if (ei && !ei.disabled) {
    const repo = ei.dataset.repo, vis = ei.dataset.private === 'true' ? 'private' : 'public';
    return confirmDialog(`Enable issues on yauj/${repo}?`, `yauj/${repo} is ${vis}${vis === 'public' ? '; anyone can then open issues' : '; only people with access can open issues'}. This runs gh repo edit --enable-issues on GitHub.`, 'Enable issues', () => { ei.disabled = true; act('/api/dev/enable-issues', { repo, confirm: true }, `Enabling issues on ${repo}`); });
  }
  const pb = e.target.closest('.repo-pause');
  if (pb && !pb.disabled) {
    const repo = pb.dataset.repo;
    if (pb.getAttribute('aria-pressed') !== 'true') { pb.disabled = true; return act('/api/dev/manager-pause', { repo, on: true }, `Pausing ${repo}`); }
    return confirmDialog(`Resume ${repo}?`, `Removes ${repo}'s pause file. Its builders start again within a minute (the machine-wide pause and the usage allowance still apply).`, 'Resume', () => { pb.disabled = true; act('/api/dev/manager-pause', { repo, on: false, confirm: true }, `Resuming ${repo}`); });
  }
  const t = e.target.closest('.unsafe-toggle'); if (!t || t.disabled) return;
  const repo = t.dataset.repo, on = t.getAttribute('aria-pressed') !== 'true';
  if (!on) return act('/api/dev/auto-merge-significant', { repo, on: false }, `Turning unsafe mode off for ${repo}`);
  confirmDialog(`Turn unsafe mode on for ${repo}?`, 'Every verified PR whose issue you approved will merge itself 5 minutes after it is announced, significant ones too, even deploy files and schema changes. Hold a PR with a hold comment or label; the kill switch file (.off) still wins. It stays on until you turn it off.', 'Turn on', () => act('/api/dev/auto-merge-significant', { repo, on: true, confirm: true }, `Turning unsafe mode on for ${repo}`));
});
function openBall(repo, b, st, ctx = {}) {
  $('ball-title').textContent = `#${b.number} ${b.title}`;
  const links = [`<a href="https://github.com/yauj/${esc(repo)}/issues/${b.number}" target="_blank" rel="noopener">Issue #${b.number}</a>`];
  const rv = reviewUrl(b); if (rv) links.push(`<a href="${esc(rv)}" target="_blank" rel="noopener">Review PR #${b.pr.number}</a>`);
  const a = ballActions(b, ctx), text = b.stage === 'pr' ? prText(b) : plainText(b.text);
  const pr = b.pr ? `<p>PR #${b.pr.number}${b.pr.mergeClass ? ` · ${esc(b.pr.mergeClass)}` : ''} · ${b.pr.verified ? 'verified' : 'not verified'}</p>` : '';
  const ss = statusText(b, ctx), sdl = `<div class="dev-status" id="ball-status">${kv('Stage', ss.stage)}${kv('Waiting on', ss.who, ss.who === 'You' ? 'warn' : '')}${kv('Why', ss.why)}${kv('Last event', ss.last)}${kv('Next step', ss.next)}${issueDecision(ctx.decisions, b.number) ? kv('Last decision', `${issueDecision(ctx.decisions, b.number).text} (${issueDecision(ctx.decisions, b.number).ago})`) : ''}${orderText(b) ? kv('Work order', orderText(b)) : ''}${fetchedText(b) ? kv('Read from GitHub', fetchedText(b), b.stale ? 'warn' : '') : ''}${costText(b.cost) ? kv('Cost', costText(b.cost)) : ''}</div>`;
  $('ball-body').innerHTML = `${sdl}<p>${esc(st.reason)}${b.priority ? ` · priority ${esc(b.priority)}` : ''}</p>${b.flags?.length ? `<p>Labels: ${esc(b.flags.join(', '))}</p>` : ''}${pr}<p>${links.join(' · ')}</p>`
    + (text ? `<div class="dev-text" id="ball-text" tabindex="0">${esc(text)}</div>` : '')
    + (b.waiver ? `<p class="pipe-note">Pace waived for this issue until ${esc(new Date(b.waiver.until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}${b.waiver.ignore90 ? ' (90% line ignored)' : ''}. The manager builds it when it is next in the queue.</p>` : '')
    + (a.mergeNote ? `<p class="pipe-note">${esc(a.mergeNote)}</p>` : '')
    + (a.rollback ? '<label>Why roll back (one line)<input id="ball-reason" type="text" maxlength="300" placeholder="Goes on the issue as a comment"></label>' : '')
    + (a.reply ? '<label>Your reply<textarea id="ball-reply" rows="4" maxlength="4000" placeholder="Posted on the issue as your own comment"></textarea></label>' : '');
  const bar = $('ball-bar'); bar.innerHTML = '';
  const btn = (label, id, cls, fn) => { const x = document.createElement('button'); x.type = 'button'; x.id = id; x.textContent = label; if (cls) x.className = cls; x.addEventListener('click', fn); bar.append(x); };
  const base = `/api/dev/issues/${b.number}`, body = { repo };
  if (a.approve) btn('Approve', 'ball-approve', '', () => { $('ball-dlg').close(); act(`${base}/approve`, body, `Approving #${b.number}`); });
  if (a.paceWaive) btn('Build now', 'ball-pace', '', () => { $('ball-dlg').close();
    confirmDialog(`Build #${b.number} now?`, `Allow #${b.number} to build even though the week is over its pace. It lasts 24 hours or until the issue closes, and covers this issue only. The pause switches and the 5-hour session limit still stop it. The issue gets a comment.`, 'Build now',
      (dlg) => act('/api/dev/pace-waive', { ...body, issue: b.number, confirm: true, ignore90: dlg.querySelector('#pace-ignore90').checked }, `Waiving the pace for #${b.number}`),
      '<label><input type="checkbox" id="pace-ignore90"> Also ignore the 90% weekly line (only if the week is already at 90% or more)</label>'); });
  if (a.reply) btn('Send reply', 'ball-send', '', () => { const t = $('ball-reply').value.trim(); if (!t) { $('ball-reply').focus(); return; } $('ball-dlg').close(); act(`${base}/comment`, { ...body, text: t }, `Replying to #${b.number}`); });
  if (a.merge) btn(`Merge PR #${b.pr.number}`, 'ball-merge', '', () => { $('ball-dlg').close();
    confirmDialog(`Merge PR #${b.pr.number}?`, `Squash-merges it into master and deletes its branch${b.pr.mergeClass === 'significant' ? ' (a significant change)' : ''}. The Pi deploys within a minute and the post-merge check follows.`, 'Merge', () => act(`/api/dev/prs/${b.pr.number}/merge`, { ...body, confirm: true }, `Merging PR #${b.pr.number}`)); });
  if (a.hold) btn(`Hold PR #${b.pr.number}`, 'ball-hold', 'secondary', () => { $('ball-dlg').close();
    confirmDialog(`Hold PR #${b.pr.number}?`, 'Adds the hold label: auto-merge will not merge it until you remove the label. The issue gets a comment.', 'Hold', () => act(`/api/dev/prs/${b.pr.number}/hold`, { ...body, confirm: true }, `Holding PR #${b.pr.number}`)); });
  if (a.rollback) btn(`Roll back PR #${b.merged.number}`, 'ball-rollback', 'secondary', () => { const r = $('ball-reason').value.trim(); if (!r) { $('ball-reason').focus(); return; } $('ball-dlg').close();
    confirmDialog(`Roll back PR #${b.merged.number}?`, 'Asks the manager to revert this merge (a revert PR, a re-check) and marks the issue needs-human. Nothing is reverted by this page.', 'Roll back', () => act(`/api/dev/prs/${b.merged.number}/rollback`, { ...body, reason: r, confirm: true }, `Rolling back PR #${b.merged.number}`)); });
  if (a.confirm) btn('Confirm tested', 'ball-confirm', '', () => { $('ball-dlg').close(); act(`${base}/confirm-tested`, body, `Confirming #${b.number}`); });
  if (mgrPanel) btn('Manager chat', 'ball-chat', 'secondary', () => { $('ball-dlg').close(); mgrPanel.toggle(true, repo); });
  btn(a.approve || a.paceWaive || a.reply || a.merge || a.confirm || a.hold || a.rollback ? 'Cancel' : 'Close', 'ball-close', 'secondary', () => $('ball-dlg').close());
  $('ball-dlg').showModal();
}

function chamberEl(host, key, title, count, small) {
  let c = host.querySelector(`[data-chamber="${key}"]`);
  if (!c) { c = document.createElement('section'); c.className = `chamber${small ? ' small' : ''}`; c.dataset.chamber = key; c.innerHTML = `<h3>${esc(title)} <small></small></h3>`; host.append(c); }
  c.querySelector('small').textContent = count; return c;
}

// The funnel drawn as SVG (design tokens in dev.css): glass-like body, the slopes and spout, and the gate flap that swings open when a ball leaves.
function funnelSvg(f) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'funnel-svg'); svg.setAttribute('width', f.width); svg.setAttribute('height', f.height); svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<path class="funnel-fill" d="${f.path} Z"/><path class="funnel-wall" d="${f.path}"/><path class="funnel-glint" d="M${f.xl + 8} ${HEAD + 6} V${f.yBody - 6}"/>`
    + `<rect class="gate-door" x="${f.gate.x1}" y="${f.gate.y - 2}" width="${f.gate.x2 - f.gate.x1}" height="5" rx="2.5"/>`;
  return svg;
}
// One pipeline into `g` (the box's .pipe). maxCount: the most balls any pipeline has in each stage, so a stage has the same height in every pipeline on the page.
function renderPipe(p, W, g, used, after, maxCount) {
  const s = p.status, mode = p.mode, gov = data.governor, allow = gov ? gov.allow : true, repoAllow = allow && !s.paused;
  const grouped = groupBoard(s, mode), ctx = { queued: grouped.queued, allow: repoAllow, paceDenied: s.verdict?.allow === false && s.verdict.code === 'pace', decisions: s.decisions }, stats = boardStats(s, data.now, mode);
  let host = g.querySelector('.chambers'); if (!host) { host = document.createElement('div'); host.className = 'chambers'; g.append(host); }
  let tubeSync = null;
  for (const def of chambersFor(mode)) {
    const list = grouped.chambers[def.id] || [], c = chamberEl(host, def.id, def.title, list.length, def.small), most = Math.max(list.length, maxCount[def.id] || 0);
    const nodes = [];
    if (def.tube) {
      const t = tubeLayout(list.length, W - 2);
      c.style.height = `${tubeLayout(most, W - 2).height}px`; c.classList.add('tube');
      // a ramp is a thin slanted bar under its balls, from half a ball before the first to the centre of the last (past it a ball drops onto the ramp below)
      for (const bd of t.bands) { const dx = bd.b.x - bd.a.x, dy = bd.b.y - bd.a.y, L = Math.hypot(dx, dy) || 1, sx = bd.a.x - (dx / L) * (BALL / 2), sy = bd.a.y - (dy / L) * (BALL / 2), len = Math.hypot(bd.b.x - sx, bd.b.y - sy), run = document.createElement('div');
        run.className = 'run'; run.style.width = `${len}px`; run.style.left = `${(sx + bd.b.x) / 2 - len / 2}px`; run.style.top = `${(sy + bd.b.y) / 2 + BALL / 2 - 3}px`; run.style.transform = `rotate(${Math.atan2(bd.b.y - sy, bd.b.x - sx)}rad)`; nodes.push(run); }
      const h = hopperState({ queued: list.length, allow: repoAllow, code: gov?.code || (s.paused ? 'paused' : null), free: s.slots?.free ?? null, waitingOn: list[0]?.waitingOn || null });
      const hop = document.createElement('div'); hop.className = `hopper ${t.hopper.side}${h.open ? ' open' : ''}`; hop.dataset.open = h.open ? '1' : '0';
      const dc = hopperDoors(h.open), dopen = hopperDoors(true);
      hop.style.setProperty('--door-l', `${dc.left}deg`); hop.style.setProperty('--door-r', `${dc.right}deg`); hop.style.setProperty('--door-l-open', `${dopen.left}deg`); hop.style.setProperty('--door-r-open', `${dopen.right}deg`);
      hop.style.left = `${Math.max(0, Math.min(W - 2 - 80, t.hopper.x + BALL / 2 - 40))}px`; hop.style.top = `${t.hopper.y}px`;
      // a funnel that cradles the next ball; under it a trapdoor split in the middle, each door hung from its outer edge (issue #679)
      hop.innerHTML = `<svg class="hopper-svg" width="80" height="44" aria-hidden="true"><path class="funnel-fill" d="M0 0 H80 L60 40 H20 Z"/><path class="funnel-wall" d="M0 0 L20 40 H60 L80 0"/><circle class="hopper-ball" cx="40" cy="20" r="18"/><rect class="door door-l" x="20" y="40" width="20" height="4" rx="2"/><rect class="door door-r" x="40" y="40" width="20" height="4" rx="2"/></svg><div class="why">${esc(h.reason)}</div>`; nodes.push(hop);
      // no tube ball carries a label: the next one rests on the hopper doors, whose own line says why they are shut, and along the slope the others are too close (the reason stays in the tap dialog)
      const els = list.map((b, i) => { const pos = t.balls[i], pair = ballEl(p.repo, b, pos.x, pos.y, ctx, { rank: pos.rank }); pair[1].classList.add('quiet'); nodes.push(...pair); return { id: b.number, x: pos.x, y: pos.y, apply: pair[0].moveTo }; });
      used.push(`${p.repo}:${def.id}`); tubeSync = () => physics.sync(`${p.repo}:${def.id}`, { kind: 'tube', path: tubePath(t.path), balls: els });
    } else {
      const f = funnelGeometry(W - 2, most, { spare: def.small ? 0 : SPARE_BALLS }); c.style.height = `${f.height}px`; c.classList.add('funnel'); nodes.unshift(funnelSvg(f));
      const els = list.map((b, i) => { const pos = f.slots[i] || f.slots[f.slots.length - 1] || { x: f.cx - BALL / 2, y: HEAD }, pair = ballEl(p.repo, b, pos.x, pos.y, ctx); nodes.push(...pair); return { id: b.number, x: pos.x, y: pos.y, apply: pair[0].moveTo }; });
      used.push(`${p.repo}:${def.id}`); after.push(() => physics.sync(`${p.repo}:${def.id}`, { kind: 'chamber', funnel: f, balls: els }));
    }
    c.querySelectorAll('.ball,.reason,.run,.hopper,.funnel-svg').forEach((x) => x.remove()); c.append(...nodes);
    if (tubeSync) { after.push(tubeSync); tubeSync = null; }
    if (def.small) c.dataset.small = '1';
  }
  return { stats, grouped };
}

function statsRows(stats, mode) {
  const rows = [kv('Shipped this week', stats.shippedThisWeek), kv('Approved to shipped', stats.avgDaysApprovedToShipped == null ? 'n/a' : `${stats.avgDaysApprovedToShipped} days on average`)];
  if (mode !== 'poc') rows.push(kv('PRs waiting for you', stats.prsWaiting ? `${stats.prsWaiting} (oldest ${hoursText(stats.prsOldestHours)})` : 'none', stats.prsWaiting ? 'warn' : ''));
  const old = Object.entries(stats.oldestHours).filter(([, h]) => h != null && h > 0).map(([id, h]) => `${id} ${hoursText(h)}`).join(', ');
  rows.push(kv('Oldest wait', old || 'none'));
  return rows.join('');
}

// Issue #881: the manager row's "Tasks: N live, M stale" (the record's count; empty without one).
/**
 * @param {{ live: number, stale: number } | null | undefined} tasks
 * @returns {string}
 */
function tasksRow(tasks) {
  const line = tasksLine(tasks);
  return line ? `<div class="kv" data-tasks><span>Tasks</span><b class="${line.tone}">${esc(line.text)}</b></div>` : '';
}
// The manager part of a repo's box: its running state and the Start / Stop button.
function mgrHtml(name, decisions, tasks = null) {
  const m = mac;
  if (!m) return `<div class="kv"><span>Manager</span><b class="warn">unavailable</b></div>`;
  if (!m.up || !Array.isArray(m.devManagers)) return `<div class="kv"><span>Manager</span><b class="warn">unavailable</b></div>`;
  const d = m.devManagers.find((x) => x.name === name); if (!d) return '';
  if (!d.enabled) return kv('Manager', 'Not set up', 'warn');
  const state = d.tmux === 'up' ? (d.pauseFile ? 'up (paused)' : 'up') : d.tmux === 'down' ? 'down' : null;
  return kv('Manager', state || 'unavailable', !state || d.tmux === 'down' || d.pauseFile ? 'warn' : '')
    + (d.tmux === 'up' && d.building?.length ? kv('Working on', d.building.map((i) => `#${i.number}`).join(', ')) : '')
    + (d.tmux === 'up' ? tasksRow(tasks) : '')
    + (managerDecision(decisions) ? `<div class="kv" data-decision><span>Last decision</span><b>${esc(managerDecision(decisions).text)} <small class="row-meta">${esc(managerDecision(decisions).ago)}</small></b></div>` : '')
    + (state ? `<div class="filterbar"><button type="button" class="secondary" data-mgr="${d.tmux === 'up' ? 'off' : 'on'}:${esc(d.name)}">${d.tmux === 'up' ? 'Stop' : 'Start'} manager</button></div>` : '');
}
// Issue #540: the Runs list of a repo box: one row per builder run (issue, how long, last commit, worktree) with Stop and Retry, each behind the confirm dialog. Pure markup from the record.
const sinceText = (t) => { if (!t) return null; const m = Math.max(0, Math.floor((Date.now() - t) / 60000)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h` : `${Math.round(m / 1440)} days`; };
export function runsHtml(repo, runs) {
  if (!Array.isArray(runs) || !runs.length) return '';
  const rows = runs.map((r) => {
    const bits = [r.started ? `running ${sinceText(r.started)}` : 'running', r.lastCommit ? `last commit ${sinceText(r.lastCommit)} ago` : 'no commit yet', r.worktree ? 'worktree kept' : 'no worktree'].join(', ');
    return `<div class="kv run-row" data-run="${r.number}"><span>#${r.number} ${esc(r.title)}<small class="row-meta"> ${esc(bits)}</small></span><b class="run-btns">${runButtons(repo, r.number, esc)}</b></div>`;
  }).join('');
  return `<div class="kv"><span><b>Runs</b></span><b>${runs.length}</b></div>${rows}`;
}
$('boxes').addEventListener('click', (e) => {
  const b = e.target.closest('.run-stop, .run-retry'); if (!b || b.disabled) return;
  const { repo, n } = b.dataset, stop = b.classList.contains('run-stop');
  confirmDialog(stop ? `Stop the builder of #${n}?` : `Retry the builder of #${n}?`,
    stop ? 'Asks the manager to end this builder, take in-progress off the issue and comment on it. The worktree is kept, so a retry continues from it.' : 'Asks the manager to start a fresh builder on this issue with the same approved plan, in the same worktree. It comments on the issue.',
    stop ? 'Stop builder' : 'Retry', () => act(`/api/dev/runs/${n}/${stop ? 'stop' : 'retry'}`, { repo, confirm: true }, `${stop ? 'Stopping' : 'Retrying'} the builder of #${n}`));
});
// issue #575: ONE right-side Managers panel (not one per repo box); its pill sits in the page's filter bar
const mgrPanel = window.LifeChatRender ? mountManagerPanel({ confirm: confirmDialog }) : null;
if (mgrPanel) document.body.append(mgrPanel.button);
const repoNames = () => orderRepos((data?.pipes || []).map((p) => p.repo), (mac?.devManagers || []).map((d) => d.name));

// On a wide screen the boxes sit side by side: their header, manager and stats parts get the same height so the pipelines (and every stage in them) line up across the row.
function align() {
  const boxes = [...document.querySelectorAll('.repo-box')].filter((b) => b.offsetParent !== null);
  for (const cls of ['rb-head', 'rb-mgr', 'rb-merge', 'rb-stats']) {
    const parts = boxes.map((b) => b.querySelector(`.${cls}`)).filter(Boolean); parts.forEach((x) => { x.style.minHeight = ''; });
    if (boxes.length > 1) { const mx = Math.max(0, ...parts.map((x) => x.offsetHeight)); parts.forEach((x) => { x.style.minHeight = `${mx}px`; }); }
  }
}

function render() {
  const g = data?.governor;
  $('budget').innerHTML = g ? kv('Budget', g.allow ? 'go' : g.code, g.allow ? '' : 'warn') + kv('Week used', g.weekly != null ? `${g.weekly}% (pace ${g.target}%)` : null) + kv('5-hour session', g.session != null ? `${g.session}%` : null) : '<div class="empty">No usage reading yet.</div>';
  const box = $('boxes'), names = repoNames(), pipes = data?.pipes || [];
  $('controls').innerHTML = controlsHtml(pipes.find((x) => x.repo === 'jyau-life') || pipes[0]);
  if (!names.length) { box.innerHTML = '<div class="empty">No dev loop status yet: the loop pushes it every tick.</div>'; $('switch').hidden = true; return; }
  if (!box.querySelector('.repo-box')) box.innerHTML = '';
  if (!names.includes(active)) active = names[0];
  const before = new Map([...box.querySelectorAll('.ball')].map((b) => [`${b.closest('.repo-box').dataset.repo}#${b.dataset.n}`, b.getBoundingClientRect().top]));
  // the most balls any pipeline has in a stage: every pipeline draws that stage at the same height
  const maxCount = {}; for (const p of pipes) for (const [id, list] of Object.entries(groupBoard(p.status, p.mode).chambers)) maxCount[id] = Math.max(maxCount[id] || 0, list.length);
  const used = [], after = [];
  mgrPanel?.setNames(names);
  if (mgrPanel) { const w = {}; for (const p of pipes) if (actionItems(p.status).length) w[p.repo] = true; mgrPanel.setWaiting(w); const dm = {}; for (const p of pipes) dm[p.repo] = recentDecisions(p.status.decisions); mgrPanel.setDecisions(dm); }   // issue #690: red dot = this manager's repo has something waiting on you
  for (const name of names) {
    let b = box.querySelector(`.repo-box[data-repo="${CSS.escape(name)}"]`);
    if (!b) { b = document.createElement('section'); b.className = 'repo-box'; b.dataset.repo = name; b.innerHTML = '<h2 class="rb-head"></h2><div class="rb-mgr mgr-card"></div><div class="rb-merge"></div><div class="rb-runs"></div><div class="rb-stats pipe-stats"></div><div class="pipe"></div>'; b.querySelector('.rb-stats').dataset.repo = name; b.querySelector('.pipe').dataset.repo = name; box.append(b); }
    b.classList.toggle('active', name === active);
    const p = pipes.find((x) => x.repo === name), mg = b.querySelector('.rb-mgr'); mg.dataset.mgrCard = name; mg.innerHTML = mgrHtml(name, p?.status?.decisions, p?.status?.tasks); mg.hidden = !mg.innerHTML;
    const head = b.querySelector('.rb-head'), mc = b.querySelector('.rb-merge'); mc.innerHTML = mergeControl(p);
    const rn = b.querySelector('.rb-runs'); rn.innerHTML = runsHtml(name, p?.status?.runs); rn.hidden = !rn.innerHTML;
    if (!p) { head.innerHTML = esc(name); b.querySelector('.rb-stats').hidden = true; b.querySelector('.pipe').hidden = true; continue; }
    b.querySelector('.rb-stats').hidden = false; b.querySelector('.pipe').hidden = false;
    const ageMin = Math.floor((Date.now() - p.status.at) / 60000), old = ageMin >= 10;
    const gr = groupBoard(p.status, p.mode), rr = repoReason({ verdict: p.status.verdict, slots: p.status.slots, paused: p.status.paused, pauseReason: p.status.pauseReason, queued: gr.queued, building: (gr.chambers.building || []).length });
    const note = old && !p.status.paused ? `<span class="pipe-note warn">updated ${ageText(ageMin)} ago</span>` : p.stale ? '<span class="pipe-note warn">status is stale</span>' : '';
    const reasonNote = rr ? `<span class="pipe-note ${rr.tone === 'ok' ? '' : rr.tone}" data-repo-reason>${esc(rr.text)}</span>` : '';
    const fl = fullLookupNote(p.status), fullNote = fl ? `<span class="pipe-note ${fl.tone}" data-full-lookup>${esc(fl.text)}</span>` : '';
    head.innerHTML = `${esc(name)} <span class="pipe-note">${p.mode === 'poc' ? 'proof of concept' : 'full pipeline'}</span>${note}${fullNote}${reasonNote}`;
    const pipe = b.querySelector('.pipe'), W = Math.floor(pipe.clientWidth || box.clientWidth - 26) || 300;
    const { stats } = renderPipe(p, W, pipe, used, after, maxCount); b.querySelector('.rb-stats').innerHTML = statsRows(stats, p.mode);
  }
  box.querySelectorAll('.repo-box').forEach((x) => { if (!names.includes(x.dataset.repo)) x.remove(); });
  renderSwitch(names); align();
  box.dataset.physics = physics.enabled() ? 'on' : 'off'; physics.prune(used); after.forEach((f) => f());
  // a ball that changed chamber falls from where it was (600 ms; none with reduced motion or on the first draw); the chamber it left opens its gate
  const now = new Map();
  box.querySelectorAll('.ball').forEach((b) => {
    const key = `${b.closest('.repo-box').dataset.repo}#${b.dataset.n}`; now.set(key, b.dataset.stage);
    const was = seen.get(key), top = before.get(key);
    if (!first && !reduced() && was && was !== b.dataset.stage) { const out = b.closest('.repo-box').querySelector(`.chamber[data-chamber="${CSS.escape(was)}"]`); if (out) { out.classList.add('gate-open'); setTimeout(() => out.classList.remove('gate-open'), 700); } }
    if (!first && !reduced() && was === 'approved' && b.dataset.stage === 'building') { dropUntil.set(b.closest('.repo-box').dataset.repo, Date.now() + 1300); }   // the next issue falls through the hopper
    if (!first && !reduced() && !physics.enabled() && was && was !== b.dataset.stage && top != null) { b.style.setProperty('--dy', `${top - b.getBoundingClientRect().top}px`); b.classList.add('drop'); b.addEventListener('animationend', () => b.classList.remove('drop'), { once: true }); }
  });
  box.querySelectorAll('.repo-box').forEach((rb) => {
    const left = (dropUntil.get(rb.dataset.repo) || 0) - Date.now(), hop = rb.querySelector('.hopper'); if (left <= 0 || !hop) return;
    hop.classList.add('dropping'); setTimeout(() => rb.querySelector('.hopper')?.classList.remove('dropping'), left);
  });
  seen.clear(); now.forEach((v, k) => seen.set(k, v)); first = false;
}

// The phone's repo switcher: a pill per repo (shown only with more than one repo; the CSS shows it on a phone only). Swiping the boxes sideways does the same.
function renderSwitch(names) {
  const sw = $('switch'); sw.hidden = names.length < 2;
  sw.innerHTML = names.map((r) => `<button type="button" class="secondary" aria-pressed="${r === active}" data-repo="${esc(r)}">${esc(r)}</button>`).join('');
}
function pick(repo) { active = repo; render(); }
$('switch').addEventListener('click', (e) => { const b = e.target.closest('[data-repo]'); if (b) pick(b.dataset.repo); });
let sx = null;
$('boxes').addEventListener('touchstart', (e) => { sx = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
$('boxes').addEventListener('touchend', (e) => {
  const names = repoNames(); if (sx == null || names.length < 2 || $('switch').offsetParent === null) return;
  const dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) < 70) return;
  const i = names.indexOf(active), n = Math.min(names.length - 1, Math.max(0, i + (dx < 0 ? 1 : -1))); if (n !== i) pick(names[n]);
});

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-mgr]'); if (!b) return;
  const [act, name] = b.dataset.mgr.split(':'), on = act === 'on', dlg = $('mgr-dlg');
  $('mgr-title').textContent = on ? `Start the ${name} manager?` : `Stop the ${name} manager?`;
  $('mgr-text').textContent = on ? `Starts the ${name} dev manager session on the Mac mini.` : `Ends the ${name} dev manager session on the Mac mini. Refused while an issue is being built.`;
  $('mgr-ok').textContent = on ? 'Start' : 'Stop'; dlg.returnValue = '';
  dlg.onclose = async () => {
    if (dlg.returnValue !== 'ok') return;
    document.querySelectorAll('[data-mgr]').forEach((x) => { x.disabled = true; }); b.textContent = on ? 'Starting...' : 'Stopping...';
    let msg;
    try { const r = await fetch('/api/system/mac/dev-manager', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: act, name }) }); if (r.status === 401) { location.href = '/login.html?next=/dev'; return; } msg = (await r.json()).message; } catch { msg = 'The request failed.'; }
    await load(); $('msg').textContent = msg || '';
  };
  dlg.showModal();
});

const ageText = (min) => (min < 1 ? 'under a minute' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);
// Issue #402: "updated N min ago" beside the Refresh pill, yellow past 10 minutes (the record carries `at`); `why` = why the last refresh did not work.
function freshNote(why) {
  const el = $('fresh'), pipes = data?.pipes || [];
  if (!pipes.length) { el.textContent = ''; el.className = 'pipe-note'; return; }
  const oldest = Math.min(...pipes.map((p) => p.status.at)), min = Math.floor((Date.now() - oldest) / 60000);
  el.textContent = `updated ${ageText(min)} ago${why ? ` (${why})` : ''}`; el.className = `pipe-note${min >= 10 ? ' warn' : ''}`;
}
// Issue #775: "Worker last seen N min ago" beside the Refresh note, red when the worker is silent or stuck (the Pi works the state out, shared/worker-heartbeat.js). No timer: it redraws with the board.
function workerNote() {
  const el = $('worker-seen'), w = data?.worker;
  if (!w) { el.textContent = ''; el.className = 'pipe-note'; return; }
  const l = heartbeatLine(w); el.textContent = `${l.text}${w.sha ? ` (${w.sha.slice(0, 7)})` : ''}`; el.className = `pipe-note${l.tone ? ` ${l.tone}` : ''}`; el.dataset.state = w.state;
}
$('worker-keeper').addEventListener('click', (e) => {
  const t = e.target.closest('button.worker-switch'); if (!t || t.disabled) return;
  const id = t.dataset.switch, on = t.getAttribute('aria-pressed') !== 'true', label = id === 'staleKill' ? 'End stale sessions' : 'Worker self-restart';
  if (on && id === 'staleKill') return confirmDialog('End stale sessions?', 'The worker will end a manager session that is stale: its stop file exists, its repo is disabled, or its tmux session has had no Claude for 10 minutes, or it is the older of two Claude processes for one manager. Never one that is mid-turn, building, or has a worktree with unpushed work. Until you turn this on it only lists them.', 'Turn on', () => { t.disabled = true; act('/api/dev/worker-switch', { name: id, on: true, confirm: true }, `${label}: ON`); });
  t.disabled = true; act('/api/dev/worker-switch', { name: id, on }, `${label}: ${on ? 'ON' : 'OFF'}`);
});
async function fetchBoard() {
  const [d, m] = await Promise.all([get('/api/system/devboard').catch(() => null), get('/api/system/mac').catch(() => null)]);
  if (d) data = d; mac = m;
  workerNote(); $('worker-keeper').innerHTML = keeperHtml(data?.worker, esc, keeperLines);
  if (data || mac) render(); else $('boxes').innerHTML = '<div class="empty">n/a</div>';
}
// The stored record shows at once; with `fresh` (page load, the Refresh pill) the worker is asked to rebuild it and the board draws again when that lands. A worker that is down just leaves the stored record.
async function load({ fresh = false } = {}) {
  $('refresh').disabled = true;
  await fetchBoard();
  if (fresh) {
    $('fresh').textContent = 'refreshing...'; $('fresh').className = 'pipe-note';
    let why = '';
    try {
      const r = await fetch('/api/dev/refresh', { method: 'POST' });
      if (r.status === 401) { location.href = '/login.html?next=/dev'; return; }
      const b = await r.json().catch(() => ({})); if (!b.ok) why = b.reason || 'refresh failed';
    } catch { why = 'refresh failed'; }
    await fetchBoard(); freshNote(why);
  } else freshNote();
  $('refresh').disabled = false;
}
$('refresh').addEventListener('click', () => load({ fresh: true }));
$('tilt').addEventListener('click', async () => { await tilt.enable(); });
document.addEventListener('visibilitychange', () => physics.setHidden(document.hidden));
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => { physics.setReduced(reduced()); if (data) render(); });
let lastW = 0; new ResizeObserver(() => { const w = Math.floor($('boxes').clientWidth); if ((data || mac) && w && w !== lastW) { lastW = w; render(); } }).observe($('boxes'));
setInterval(() => { if (!document.hidden) load(); }, 30_000);
// A push or banner link (issue #681) opens `/dev#<repo>/<issue>` (or `#<repo>`): show that repo's pipe and open the issue's ball, once.
function openFromHash() {
  const t = hashTarget(location.hash); if (!t || !data?.pipes?.some((p) => p.repo === t.repo)) return;
  pick(t.repo); if (t.n) document.querySelector(`.ball[data-repo="${t.repo}"][data-n="${t.n}"]`)?.click();
}
load({ fresh: true }).then(openFromHash);

watchNotifications();   // the in-page banner for new action items (issue #394; switches on Settings)
