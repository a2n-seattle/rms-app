// The Manager panel of the Dev board (issues #507, #575): ONE right-side panel, built like the Local chat's .chatpanel (public/assets/chat.js), opened from the Managers pill on the page.
// A pill <select> in its header jumps between the managers' conversations (state word beside each name). It draws with the Local chat's renderer (public/assets/chat-render.js) and talks to
// /api/dev/manager/<name>/{chat,message,interrupt}. Closed = no timer and no call; open = the selected manager is read every 5 s while the tab is visible (the others once when the panel
// opens). Issue #925: you can type and send at any time (a queue sends one message at a time and each shows as a queued bubble until the transcript has it), a draft is kept per manager,
// the log never moves while you read above its bottom (a jump button brings you down), Return is a new line and Cmd/Ctrl+Return sends, and the header is one row with a "..." menu.
import { bindScrollFade, bindViewport, composer, isNear, jumpButton, logWrap, makeSendQueue, menuButton, pendingStep, queuedNode, redrawLog, sameMessage, SEND_GAP_MS, swapDraft } from '../assets/chat-ui.js';
import { createLoginBanner } from './manager-login.js';
const R = () => window.LifeChatRender;
/** @typedef {import('../assets/chat-ui.js').PendingMessage & { id: number }} Sent */
const POLL_MS = 5000;
const DRAFT_KEY = 'life.dev.mgr.drafts', CHOICE_KEY = 'life.dev.manager', PROC_KEY = 'life.dev.mgr.procs', SEEN_KEY = 'life.dev.mgr.seen', VIEW_KEY = 'life.dev.mgr.view', MACH_KEY = 'life.dev.mgr.machine';
const STATE_TEXT = { working: 'working', waiting: 'idle', idle: 'idle', stopped: 'stopped' };

/** The state word for a read result (working / idle / stopped / unavailable). Pure. */
export function stateText(r) { return r?.loggedOut ? 'logged out' : r?.state ? (STATE_TEXT[r.state] || r.state) : 'unavailable'; }
/** The dot of a manager (issue #690): 'needs' (red: waits on you) beats 'reply' (blue: a new answer since you last looked); null = none. Pure. */
export const dotKind = ({ waiting = false, reply = false } = {}) => (waiting ? 'needs' : reply ? 'reply' : null);
const DOT = { needs: { mark: '\u25CF', word: 'needs you' }, reply: { mark: '\u25CB', word: 'new reply' } };
/** The text of one dropdown option: the name and its state word (just the name until it was read), then the dot and its word when there is one (a native option cannot be coloured, so symbol and word carry it). Pure. */
export const optionLabel = (name, r, dot = null) => `${DOT[dot] ? `${DOT[dot].mark} ` : ''}${r === undefined ? name : `${name} (${stateText(r)})`}${DOT[dot] ? ` \u00B7 ${DOT[dot].word}` : ''}`;
/** A short signature of the manager's last answer: null when the last turn is yours (or there is none), else the turn count and text. Your own message is never a reply; tool-only turns carry no text. Pure. */
export function replySig(r) {
  const t = (r?.turns || []).at(-1); if (!t || t.role === 'me' || !String(t.text || '').trim()) return null;
  const x = String(t.text); let h = 0; for (let i = 0; i < x.length; i++) h = (h * 31 + x.charCodeAt(i)) | 0;
  return `${r.turns.length}:${x.length}:${h}`;
}
/** Is there a reply you have not seen? seen = the signature when you last had this manager open; undefined = never looked (the first read sets the baseline, no dot). Pure. */
export const hasNewReply = (r, seen) => { const s = replySig(r); return s !== null && seen !== undefined && s !== seen; };
/** Which manager is shown: the remembered one if it still exists, else the wanted one, else the first. Pure. */
export function pickManager(names, ...wanted) { for (const w of wanted) if (w && names.includes(w)) return w; return names[0] || null; }
/** True when any known read says a manager is working. Pure. */
/** Issue #1000: managers with an open session (working, waiting or idle, not logged out) first; a stable sort, the input is not changed. */
/** @param {any} r */
export const isOpen = (r) => !!r && !r.loggedOut && ['working', 'waiting', 'idle'].includes(r.state);
/**
 * @param {string[]} names
 * @param {Record<string, any> | undefined} reads
 */
export const sortOpenFirst = (names, reads) => [...names.filter((/** @type {string} */ n) => isOpen(reads?.[n])), ...names.filter((/** @type {string} */ n) => !isOpen(reads?.[n]))];

export const anyWorking = (reads) => Object.values(reads || {}).some((r) => r?.state === 'working');
/** The button's dot: the strongest dot over all managers. Pure. */
export const buttonDot = (kinds) => (kinds.includes('needs') ? 'needs' : kinds.includes('reply') ? 'reply' : null);
/** "5s", "3 min", "2 h 5 min": how long a sub-process ran or has been running (issue #680). Pure. */
export function duration(ms) {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000)); if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
/** The sub-process lines of a read: running ones first, then the finished ones (a failed one is marked, never hidden). [{ label, status: running|done|failed, text }]. Pure. */
export function activityRows(r, nowMs = Date.now()) {
  return (Array.isArray(r?.running) ? r.running : []).map((x) => {
    const status = x.endedAt == null ? 'running' : x.ok === false ? 'failed' : 'done', span = (x.endedAt ?? nowMs) - (x.since ?? nowMs);
    return { label: x.label, status, text: x.since ? duration(span) : '', ...(x.id ? { id: x.id } : {}), ...(x.last?.tool ? { last: activityText(x.last).replace(/^Working: /, '') } : {}) };
  });
}
/** The tag of one sub-process line (issue #688): the word always stays, the colour and the symbol are the second signal. Running = amber with a dot, Done = green check, Failed = red cross. Pure. */
export const tagOf = (status) => ({ running: { word: 'Running', mark: '●', cls: 'tag est' }, done: { word: 'Done', mark: '✓', cls: 'tag ok' }, failed: { word: 'Failed', mark: '✕', cls: 'tag bad' } }[status] || { word: String(status), mark: '', cls: 'tag' });
/** The strip above the conversation (issue #688): the sub-process lines when the setting is on, plus a "Working" line while the manager is busy with none listed. [{ ...row } | { working: true }]. Pure. */
export function stripRows(r, on = true) {
  if (!on || !r) return [];
  const rows = activityRows(r); return rows.length ? rows : r.state === 'working' ? [{ working: true }] : [];
}
/** Issue #877: "Working on #874: Bash ci:local" from the worker's `activity` ({ tool, arg, issue }); '' when there is none. Pure. */
export function activityText(a) {
  if (!a || !a.tool) return '';
  return `Working${a.issue ? ` on #${a.issue}` : ''}: ${a.tool}${a.arg ? ` ${a.arg}` : ''}`;
}
/** Issue #877: the Thinking line's state after a read: beats go up by one per poll (no timer), `news` is when the conversation or the activity last changed. Pure. */
export function thinkStep(prev, r, nowMs = Date.now()) {
  const k = `${turnsKey(r)}|${JSON.stringify(r?.activity ?? null)}`;
  return { beats: (prev?.beats ?? -1) + 1, news: prev && prev.k === k ? prev.news : nowMs, k };
}
/** The turns to draw (issue #814): machine messages (loop wakeups, skill prompts, Dev board actions) only when asked for. Pure. */
export const visibleTurns = (r, showMachine = false) => (r?.turns || []).filter((t) => showMachine || !t.machine);
/** Consecutive identical decision rows become one with a count ("Granted #783 x5", the newest time). [{ text, ago, n }]. Pure. */
export function collapseDecisions(rows) {
  const out = [];
  for (const x of Array.isArray(rows) ? rows : []) { const last = out[out.length - 1]; if (last && last.text === x.text) last.n++; else out.push({ text: x.text, ago: x.ago, n: 1 }); }
  return out;
}
/** Which turns changed? A cheap key so an identical answer does not redraw (and jump the scroll). Pure. */
export const turnsKey = (r) => JSON.stringify([r?.state, r?.note, (r?.turns || []).map((t) => [t.role, t.text, (t.actions || []).length, t.machine ? 1 : 0]), (r?.running || []).map((x) => [x.label, x.endedAt, x.ok, x.last?.tool, x.last?.arg]), r?.activity?.tool, r?.activity?.arg, r?.activity?.issue]);

/** Issue #840: the cursor for the next older page: the last loaded page's own, else the live read's. undefined = none (the history ends). Pure. */
export function nextCursor(h, r) { const p = h?.pages?.[0]; const c = p ? p.older : r?.older; return typeof c === 'string' && c ? c : null; }
/** Issue #863: update the ONE "Earlier messages" button in place (label, disabled) and return it, so a redraw re-inserts the same node instead of a new one. */
export function syncMoreButton(b, loading) { const text = loading ? 'Loading...' : 'Earlier messages'; if (b.textContent !== text) b.textContent = text; b.disabled = !!loading; return b; }
/** Issue #840: a page's turns minus the ones the live window already shows (the live window slides while you read): drops trailing turns with the same role and text. Pure. */
export function trimOverlap(pageTurns, liveTurns) {
  const seen = new Set((liveTurns || []).map((t) => `${t.role}|${t.text}`)), out = [...(pageTurns || [])];
  while (out.length && seen.has(`${out.at(-1).role}|${out.at(-1).text}`)) out.pop();
  return out;
}
/** Issue #840: "Session started Dec 23, 3:12 AM" (local time), or a plain "Session start" when the time is not known. Pure. */
export function dividerText(iso, locale) {
  const t = Date.parse(iso); if (!Number.isFinite(t)) return 'Session start';
  return `Session started ${new Date(t).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
}
/** Issue #840: the items above the live turns, oldest first: [{ divider } | { turn }]. A page that reaches the start of its session gets "Session started ..." on top, a missing one "History ends here". Pure. */
export function historyItems(pages, showMachine = false) {
  const out = [];
  for (const p of pages || []) {
    if (p.missing) { out.push({ divider: 'History ends here' }); continue; }
    if (p.startsHere) out.push({ divider: dividerText(p.startedAt) });
    for (const t of (p.turns || [])) if (showMachine || !t.machine) out.push({ turn: t });
  }
  return out;
}

/** Issue #1065: the id of a message for "which long ones are open" (its role and text; the transcript has no ids). Pure. */
/** @param {any} t */
export function turnId(t) { return `${t?.role || ''}|${t?.text || ''}`; }
/** Issue #1065: the long messages that show open: the newest message plus the ones opened by hand (`manual`, a Set of turnId). Pure. */
/**
 * @param {any[] | undefined} turns
 * @param {Set<string> | undefined} manual
 * @returns {Set<string>}
 */
export function openSet(turns, manual) {
  const out = new Set(manual || []);
  if (turns?.length) out.add(turnId(turns[turns.length - 1]));
  return out;
}

export function mountManagerPanel({ names = [], confirm = (title, text, ok, fn) => fn(), fetchFn = (u, o) => fetch(u, o), storage = () => localStorage } = {}) {
  const { h, messageNode } = R();
  /** @type {Record<string, any>} name -> the last read result (null = could not be read); any: the worker's read shape is documented in worker/manager-chat.js */
  const reads = {};
  let waitingMap = {}, seen = {};   // waitingMap: manager -> true when the Dev board says it needs you; seen: manager -> reply signature when last looked
  try { seen = JSON.parse(storage().getItem(SEEN_KEY) || '{}') || {}; } catch { seen = {}; }
  const saveSeen = () => { try { storage().setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* not kept */ } };
  const kindOf = (n) => dotKind({ waiting: !!waitingMap[n], reply: !!reads[n] && hasNewReply(reads[n], seen[n]) });
  function markSeen(n) { const r = reads[n]; if (!r || !isOpen) return; const s = replySig(r); if (s !== null && seen[n] !== s) { seen[n] = s; saveSeen(); } else if (s === null && seen[n] === undefined) { seen[n] = ''; saveSeen(); } }
  let decisionMap = {};
  /** @type {Record<string, any>} */
  const hist = {};   // issue #840: name -> { pages: [oldest first], loading, error } (the older sessions, loaded one page at a time)
  /** @type {{ top: number, height: number } | null} */
  let anchor = null;   // the scroll position to keep after an older page was put on top
  /** @type {{ id: string, label: string } | null} */
  let agent = null;
  /** @type {any} the sub-agent's read result (same shape as a manager read) */
  let agentRead = null;
  /** @type {any} the selected manager's name, null before one is chosen (any: it indexes the maps below) */
  let current = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;
  let showProc = true, view = 'chat', showMachine = false, list = [...names], key = '', stopped = true, isOpen = false, stickBottom = true;
  /** @type {Record<string, string>} */
  let drafts = {};   // issue #925: manager -> the text typed and not sent
  try { drafts = JSON.parse(storage().getItem(DRAFT_KEY) || '{}') || {}; } catch { drafts = {}; }
  const saveDrafts = () => { try { storage().setItem(DRAFT_KEY, JSON.stringify(drafts)); } catch { /* not kept */ } };
  /** @type {Record<string, Sent[]>} */
  const pending = {};   // issue #925: manager -> messages posted and not yet in its transcript [{ id, text, at, base, viaInbox }]
  const remembered = () => { try { return storage().getItem(CHOICE_KEY); } catch { return null; } };
  try { showProc = storage().getItem(PROC_KEY) !== 'off'; } catch { /* default on */ }
  try { view = storage().getItem(VIEW_KEY) === 'decisions' ? 'decisions' : 'chat'; showMachine = storage().getItem(MACH_KEY) === 'on'; } catch { /* defaults */ }
  const rememberView = () => { try { storage().setItem(VIEW_KEY, view); storage().setItem(MACH_KEY, showMachine ? 'on' : 'off'); } catch { /* not kept */ } };
  const rememberProc = () => { try { storage().setItem(PROC_KEY, showProc ? 'on' : 'off'); } catch { /* not kept */ } };
  const remember = (n) => { try { storage().setItem(CHOICE_KEY, n); } catch { /* a private window: the choice is just not kept */ } };
  const url = (p, name = current) => `/api/dev/manager/${encodeURIComponent(name)}/${p}`;

  const dot = h('i', { class: 'mgr-dot', hidden: true, 'aria-hidden': 'true' });
  const button = h('button', { type: 'button', class: 'chatfab', id: 'mgr-open', title: 'Managers', 'aria-label': 'Managers', 'aria-expanded': 'false', 'aria-controls': 'mgrpanel' }, '\u{1F4AC}', dot);   // issue #1076: the page's one chat symbol (the Local chat is not loaded on /dev)
  const select = h('select', { id: 'mgr-select', 'aria-label': 'Manager' });
  const log = h('div', { class: 'chatlog scrollfade', role: 'log', 'aria-live': 'polite', 'aria-label': 'Manager conversation' });
  bindScrollFade(log);
  const jump = jumpButton(log), wrap = logWrap(log, jump);
  const convBox = h('input', { type: 'checkbox', id: 'mgr-conv', checked: showProc });
  convBox.checked = showProc;
  const machBox = h('input', { type: 'checkbox', id: 'mgr-machine' });
  machBox.checked = showMachine;
  const convRow = h('div', { class: 'controls mgr-conv' }, h('label', { class: 'chk' }, convBox, 'Show processes'), h('label', { class: 'chk' }, machBox, 'Show machine messages'));
  const chatBtn = h('button', { type: 'button', id: 'mgr-view-chat' }, 'Chat'), decBtn = h('button', { type: 'button', id: 'mgr-view-decisions' }, 'Decisions');
  const viewRow = h('div', { class: 'seg mgr-view', role: 'group', 'aria-label': 'Panel view' }, chatBtn, decBtn);
  const decisionsBox = h('div', { class: 'mgr-decisions', 'aria-label': 'Recent decisions', hidden: true });
  const loginBanner = createLoginBanner({ h, fetchFn, confirm, onChange: (n) => { readOne(n); readAll(); } });   // issue #959: the Log in button of a logged-out manager
  const strip = h('div', { class: 'mgr-strip', 'aria-label': 'Manager sub-processes' });
  const backBtn = h('button', { type: 'button', class: 'compact secondary mgr-back' }, 'Back');
  const agentBar = h('div', { class: 'controls mgr-agentbar', hidden: true }, backBtn, h('span', { class: 'row-meta mgr-agentname' }));
  const think = h('div', { class: 'mgr-think', 'aria-label': 'Manager is working', hidden: true });   // issue #877: the shared Thinking line under the conversation
  const note = h('p', { class: 'pipe-note mgr-note', role: 'status' });
  const input = h('textarea', { rows: '2', maxlength: '2000', placeholder: 'Tell the manager what to do', 'aria-label': 'Message to the manager' });
  const comp = composer({ input, onSubmit: () => submit() }), form = comp.form, send = comp.send;
  const stop = h('button', { type: 'button', class: 'compact secondary mgr-stop', 'aria-label': 'Stop now', hidden: true }, 'Stop');   // in the header only while the manager works
  const stopItem = h('button', { type: 'button', class: 'compact secondary mgr-stop-item' }, 'Stop turn');
  const close = h('button', { type: 'button', class: 'compact', 'aria-label': 'Close managers' }, '\u00D7');
  const title = h('span', { class: 'mgr-title', role: 'status' }, 'Managers');
  const menu = menuButton(h('div', { class: 'mgr-pick' }, h('span', { class: 'row-meta' }, 'Manager'), select), viewRow, convRow, stopItem);   // the selector lives here once a chat is open
  const root = h('aside', { class: 'chatpanel mgrpanel', id: 'mgrpanel', hidden: true, 'aria-label': 'Managers' },
    h('div', { class: 'chathead' }, title, h('span', { class: 'chatbtns' }, stop, menu, close)), decisionsBox, agentBar, loginBanner.node, strip, wrap, think, note, form);

  // issue #769: a stopped manager can still be typed to (sending starts it); only Stop turn needs a running session. Issue #925: typing and sending are never blocked by a send in flight.
  const setEnabled = () => { const off = !current || !!agent; input.disabled = off; send.disabled = off; for (const el of [stop, stopItem]) el.disabled = off || stopped; input.placeholder = stopped && current ? 'Sending starts this manager' : 'Tell the manager what to do'; };
  function drawTitle() { loginBanner.update(current, agent ? null : reads[current]); title.textContent = current ? `${current} \u00B7 ${stateText(reads[current])}` : 'Managers'; stop.hidden = !current || !!agent || reads[current]?.state !== 'working'; }
  function drawOptions() {
    select.replaceChildren(...sortOpenFirst(list, reads).map((n) => h('option', { value: n, selected: n === current }, optionLabel(n, reads[n], kindOf(n)))));
    if (current) select.value = current;
    const k = buttonDot(list.map(kindOf)); dot.hidden = !k; if (k) dot.dataset.kind = k; else delete dot.dataset.kind;
    button.setAttribute('aria-label', k ? `Managers, ${DOT[k].word}` : 'Managers'); drawTitle();
  }
  const subRow = (x) => {
    const t = tagOf(x.status), body = [h('span', { class: 'what' }, x.label, h('span', { class: 'row-meta' }, x.text ? ` ${x.status === 'running' ? 'for' : 'took'} ${x.text}` : ''), x.last ? [h('br'), h('span', { class: 'row-meta mgr-last' }, x.last)] : null), h('span', { class: t.cls }, `${t.mark} ${t.word}`)];
    if (!x.id) return h('div', { class: 'row mgr-sub', 'data-status': x.status }, ...body);
    const b = h('button', { type: 'button', class: 'row mgr-sub mgr-tap', 'data-status': x.status, 'aria-label': `${x.label}: open its conversation` }, ...body);
    b.addEventListener('click', () => openAgent(x)); return b;
  };
  const workingRow = () => h('div', { class: 'row mgr-sub mgr-working', 'data-status': 'running' }, h('span', { class: 'what' }, 'Working', h('span', { class: 'row-meta' }, ' no sub-process yet')), h('span', { class: tagOf('running').cls }, `${tagOf('running').mark} Running`));
  function drawStrip(r) {
    const rows = agent ? [] : stripRows(r, showProc), k = JSON.stringify(rows);
    if (strip.dataset.k === k) return; strip.dataset.k = k;
    strip.replaceChildren(...rows.map((x) => (x.working ? workingRow() : subRow(x)))); strip.hidden = !rows.length;
  }
  /** @type {Record<string, any>} */
  const thinkState = {};   // name -> { beats, news, k } (issue #877)
  function drawThink(r) {
    const on = !agent && view === 'chat' && r?.state === 'working', st = thinkState[current];
    const near = isNear(log);   // issue #925: the line resizes the log; follow only when you were at the bottom, never move a reader
    if (!on || !st) { const was = !think.hidden; think.hidden = true; think.replaceChildren(); if (was && near) log.scrollTop = log.scrollHeight; jump.update(); return; }
    const label = R().thinkingLabel(st.beats, Date.now() - st.news), detail = activityText(r.activity);
    think.replaceChildren(R().thinkingNode(label, detail)); think.hidden = false; if (near) log.scrollTop = log.scrollHeight; jump.update();
  }
  /** @type {Record<string, Set<string>>} */
  const manualOpen = {};   // issue #1065: manager -> the long messages opened by hand, until you send a message
  let newestId = '';
  const manualKey = () => (agent ? `agent:${agent.id}` : String(current));
  const manualSet = () => (manualOpen[manualKey()] ||= new Set());
  let moreBtn = null;
  const makeMoreButton = () => { const b = h('button', { type: 'button', class: 'compact secondary mgr-more' }); b.addEventListener('click', () => loadOlder()); return b; };
  function drawLog(r) {
    stopped = !r || r.state === 'stopped' || !r.state; setEnabled();
    const src = agent ? agentRead : r, dec = view === 'decisions' && !agent;
    convRow.style.display = stopped || agent || dec ? 'none' : ''; agentBar.hidden = !agent; viewRow.hidden = !!agent;
    chatBtn.setAttribute('aria-pressed', String(view === 'chat')); decBtn.setAttribute('aria-pressed', String(view === 'decisions'));
    wrap.style.display = dec ? 'none' : ''; drawDecisions(); drawTitle();
    if (dec) { strip.hidden = true; strip.dataset.k = ''; think.hidden = true; note.textContent = r?.note || ''; return; }
    drawStrip(r); drawThink(r);
    const hs = agent ? null : (hist[current] ||= { pages: [], loading: false, error: '' }), cursor = agent ? null : nextCursor(hs, r);
    const bubbles = agent ? [] : queuedBubbles(current, r);
    const k = `${current}|${agent?.id || ''}|${showMachine}|${turnsKey(src)}|${hs ? `${hs.pages.length}|${cursor}|${hs.loading}|${hs.error}` : ''}|${JSON.stringify(bubbles.map((b) => [b.id, b.label, !!b.remove]))}`; if (k === key) return; key = k;
    const first = stickBottom; stickBottom = false;
    redrawLog(log, () => {
    log.setAttribute('aria-label', agent ? 'Sub-agent conversation' : 'Manager conversation');
    const shown = visibleTurns(src, showMachine);
    const opened = openSet(shown, manualSet());
    newestId = shown.length ? turnId(shown[shown.length - 1]) : '';
    /** @type {(t: any, set: Set<string>) => any} */
    const longNode = (t, set) => { const id = turnId(t), n = messageNode(t, { collapseAt: 1200, open: set.has(id) }), d = n.querySelector?.('details.chatlong'); if (d) d.dataset.mid = id; return n; };
    const top = [];
    if (cursor) top.push(syncMoreButton(moreBtn ||= makeMoreButton(), hs.loading));   // ONE node for the page's life: a redraw never detaches a tap in flight (issue #863)
    if (hs?.error) top.push(h('p', { class: 'row-meta mgr-histerr', role: 'status' }, hs.error));
    if (hs) for (const it of historyItems(hs.pages, showMachine)) top.push(it.divider ? h('div', { class: 'mgr-divider', role: 'separator' }, it.divider) : longNode(it.turn, opened));
    if (!agent && r?.startsHere && r.startedAt && shown.length) top.push(h('div', { class: 'mgr-divider', role: 'separator' }, dividerText(r.startedAt)));
    log.replaceChildren(...top, ...(shown.length ? shown.map((t) => longNode(t, opened)) : (bubbles.length ? [] : [h('p', { class: 'row-meta' }, agent ? (agentRead ? 'Nothing said yet.' : 'Reading...') : !r ? 'Could not read this manager.' : stopped ? 'The manager is stopped. Type a message and press Send to start it, or use its card on the board.' : 'Nothing said yet in this session.')])), ...bubbles.map((b) => queuedNode({ text: b.text, label: b.label, onRemove: b.remove })));
    }, { first, jump, arrived: !anchor });
    if (anchor) { log.scrollTop = anchor.top + (log.scrollHeight - anchor.height); anchor = null; jump.update(); }
    note.textContent = agent ? (agentRead?.note || '') : r?.note || flash;
  }
  // Issue #840: ONE older page per call: on scroll to the top or on the "Earlier messages" pill; never all at once
  async function loadOlder() {
    const name = current, hs = hist[name] ||= { pages: [], loading: false, error: '' }, cursor = nextCursor(hs, reads[name]);
    if (!cursor || hs.loading || agent) return;
    hs.loading = true; hs.error = ''; key = ''; drawLog(reads[name] ?? null);
    try {
      const resp = await fetchFn(`${url('chat', name)}?before=${encodeURIComponent(cursor)}`); if (resp.status === 401) { location.href = '/login.html?next=/dev'; return; }
      const j = await resp.json().catch(() => ({}));
      if (!resp.ok || !j.ok) hs.error = j.message || `Could not load earlier messages (${resp.status}).`;
      else {
        const turns = hs.pages.length ? j.turns : trimOverlap(j.turns, reads[name]?.turns);
        anchor = name === current ? { top: log.scrollTop, height: log.scrollHeight } : null;
        hs.pages.unshift({ turns, startedAt: j.startedAt, startsHere: !!j.startsHere, older: j.older ?? null, missing: !!j.missing });
      }
    } catch { hs.error = 'Could not reach the app.'; }
    hs.loading = false; key = ''; if (name === current) drawLog(reads[name] ?? null);
  }
  // issue #883: only a scroll the person made loads a page. A script's own scroll (the redraw's anchor, a tap that scrolls the pill into view) must not start the NEXT page under a click in flight.
  let gesture = false;
  for (const ev of ['wheel', 'touchstart', 'touchmove', 'keydown']) log.addEventListener(ev, () => { gesture = true; }, { passive: true });
  log.addEventListener('scroll', () => { if (gesture && log.scrollTop < 40 && !agent && !document.hidden) { gesture = false; loadOlder(); } }, { passive: true });
  async function readAgent() {
    if (!agent) return; const want = agent.id;
    try {
      const resp = await fetchFn(`/api/dev/manager/${encodeURIComponent(current)}/agent/${want}`); if (resp.status === 401) { location.href = '/login.html?next=/dev'; return; }
      const j = await resp.json().catch(() => ({})); if (!agent || agent.id !== want) return;
      agentRead = resp.ok ? j : { turns: [], note: j.message || `Could not read the sub-agent (${resp.status}).` };
    } catch { if (!agent || agent.id !== want) return; agentRead = { turns: [], note: 'Could not reach the app.' }; }
    key = ''; drawLog(reads[current] ?? null);
  }
  function openAgent(x) { agent = { id: x.id, label: x.label }; agentRead = null; key = ''; stickBottom = true; agentBar.querySelector('.mgr-agentname').textContent = x.label; backBtn.textContent = `Back to ${current}`; drawLog(reads[current] ?? null); readAgent(); }
  window.addEventListener('lifechat-markdown', () => { key = ''; drawLog(reads[current] ?? null); });   // the Markdown renderer finished loading after the first draw
  function closeAgent() { agent = null; agentRead = null; key = ''; stickBottom = true; drawLog(reads[current] ?? null); }
  async function readOne(name) {
    try {
      const resp = await fetchFn(url('chat', name)); if (resp.status === 401) { location.href = '/login.html?next=/dev'; return; }
      const j = await resp.json().catch(() => ({}));
      if (!resp.ok) { reads[name] = null; if (name === current) { key = ''; drawLog(null); note.textContent = j.message || `Could not read the manager (${resp.status}).`; } }
      else { const first = seen[name] === undefined && isOpen; if (first) { seen[name] = replySig(j) ?? ''; saveSeen(); } reads[name] = j; thinkState[name] = thinkStep(thinkState[name], j); if (name === current) { drawLog(j); markSeen(name); } }
    } catch { reads[name] = null; if (name === current) { key = ''; drawLog(null); note.textContent = 'Could not reach the app.'; } }
    drawOptions();
  }
  const readAll = () => Promise.all(list.filter((n) => n !== current).map(readOne));
  let lastStatus = 0, flash = '';   // the HTTP status of the last post (0 = no answer, so a send can retry a 429); flash: the line after a send, kept over redraws until the next action (0 = no answer), so a send can retry a 429
  async function post(path, payload, name = current) {
    note.textContent = ''; flash = ''; lastStatus = 0;
    try {
      const resp = await fetchFn(url(path, name), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload || {}) });
      lastStatus = resp.status;
      if (resp.status === 401) { location.href = '/login.html?next=/dev'; return false; }
      const j = await resp.json().catch(() => ({}));
      if (!resp.ok) { note.textContent = j.message || j.error || `Failed (${resp.status}).`; return false; }
      return j && typeof j === 'object' ? j : true;
    } catch { note.textContent = 'Could not reach the app.'; return false; }
  }
  // Issue #925: ONE message at a time per panel, in order. A message you send shows at once as a queued bubble; it stays until the manager's transcript has it (or 10 minutes: "not delivered yet").
  /** @param {{ turns?: { role: string, text: string }[] } | null | undefined} r @param {string} text @returns {number} */
  const countMe = (r, text) => (r?.turns || []).filter((t) => t.role === 'me' && sameMessage(text, t.text)).length;
  /** @param {import('../assets/chat-ui.js').QueueItem} item */
  async function runSend(item) {
    const name = String(item.name), wasStopped = !reads[name] || reads[name].state === 'stopped';
    let r = await post('message', { text: item.text }, name);
    for (let again = 0; !r && lastStatus === 429 && again < 2; again++) { await new Promise((res) => setTimeout(res, 2200)); r = await post('message', { text: item.text }, name); }
    if (!r) {   // not sent: the text goes back into the box (or the manager's draft), the note says why
      const why = note.textContent;
      if (name === current && !input.value.trim()) { input.value = item.text; drafts[name] = item.text; comp.grow(); } else if (!drafts[name]) drafts[name] = item.text;
      saveDrafts(); note.textContent = why; return;
    }
    (pending[name] ||= []).push({ id: item.id, text: item.text, at: Date.now(), base: countMe(reads[name], item.text), viaInbox: !!r.started });
    flash = wasStopped ? (r.message || 'Starting the manager, your message is queued.') : reads[name]?.state === 'working' ? 'Queued: the manager reads it when its turn ends.' : 'Sent.';
    note.textContent = flash; await readOne(name);
  }
  const sendQ = makeSendQueue({ gapMs: SEND_GAP_MS, run: runSend, onChange: () => { key = ''; drawLog(reads[current] ?? null); } });
  /** The bubbles under the conversation: sent but not in the transcript yet, then the ones still waiting to be sent. [{ id, text, label, remove? }] */
  /** @param {string} name @param {any} r the last read of that manager @returns {{ id: string, text: string, label: string, remove: (() => void) | null }[]} */
  function queuedBubbles(name, r) {
    const now = Date.now(), out = [];
    pending[name] = (pending[name] || []).filter((x) => pendingStep(x, r, now) !== 'drop');
    for (const x of pending[name]) {
      const late = pendingStep(x, r, now) === 'late';
      out.push({ id: `p${x.id}`, text: x.text, label: late ? 'Not delivered yet' : x.viaInbox ? 'Queued: read when the manager starts' : 'Queued', remove: late ? () => { pending[name] = pending[name].filter((y) => y !== x); key = ''; drawLog(reads[current] ?? null); } : null });
    }
    for (const x of sendQ.items().filter((y) => y.name === name)) {
      out.push({ id: `q${x.id}`, text: x.text, label: x.state === 'running' ? 'Sending...' : 'Queued', remove: x.state === 'waiting' ? () => { if (sendQ.remove(x.id) && name === current && !input.value.trim()) { input.value = x.text; drafts[name] = x.text; saveDrafts(); comp.grow(); } } : null });
    }
    return out;
  }
  function submit() {
    const text = input.value.trim(); if (!text || !current || agent) return;
    input.value = ''; drafts[current] = ''; saveDrafts(); comp.grow(); note.textContent = ''; flash = '';
    delete manualOpen[String(current)]; key = '';   // issue #1065: sending folds what you opened by hand
    stickBottom = true; sendQ.add(text, { name: current });   // your own message always brings you to the bottom
  }

  function choose(name) {
    if (!name || name === current) return;
    input.value = swapDraft(drafts, current, name, input.value); saveDrafts(); comp.grow();   // issue #925: each manager keeps its own draft
    current = name; remember(name); agent = null; agentRead = null; key = ''; stickBottom = true; note.textContent = ''; stopped = true; drawOptions(); setEnabled(); drawDecisions();
    log.replaceChildren(h('p', { class: 'row-meta' }, 'Reading...'));
    if (isOpen) readOne(name);
  }
  function setNames(next) {
    const same = next.length === list.length && next.every((n, i) => n === list[i]); if (same) return;
    list = [...next]; if (!list.includes(current)) { current = null; choose(pickManager(list, remembered())); } else drawOptions();
  }
  const tick = () => { if (!document.hidden && current) { readOne(current); if (agent) readAgent(); } };
  const arm = () => { if (timer === null) timer = setInterval(tick, POLL_MS); };
  const disarm = () => { if (timer !== null) { clearInterval(timer); timer = null; } };
  const fit = bindViewport(root);   // phone: the panel is exactly the visible screen (iOS keyboard, toolbar), one shared rule with the Local chat (issue #925)
  function toggle(on, name) {
    isOpen = on === undefined ? root.hidden : on;
    root.hidden = !isOpen; button.setAttribute('aria-expanded', String(isOpen));
    document.body.classList.toggle('chatopen', isOpen); document.documentElement.classList.toggle('chatopen', isOpen); fit();
    if (isOpen) { if (name && list.includes(name)) choose(name); else if (!current) choose(pickManager(list, remembered())); key = ''; stickBottom = true; if (reads[current]) drawLog(reads[current]); comp.grow(); readOne(current); readAll(); arm(); input.focus({ preventScroll: true }); }
    else disarm();
  }
  button.addEventListener('click', () => toggle());
  close.addEventListener('click', () => toggle(false));
  const setView = (v) => { view = v; rememberView(); key = ''; stickBottom = true; drawLog(reads[current] ?? null); };
  chatBtn.addEventListener('click', () => setView('chat')); decBtn.addEventListener('click', () => setView('decisions'));
  machBox.addEventListener('change', () => { showMachine = machBox.checked; rememberView(); key = ''; drawLog(reads[current] ?? null); });
  convBox.addEventListener('change', () => { showProc = convBox.checked; rememberProc(); strip.dataset.k = ''; drawLog(reads[current] ?? null); });
  backBtn.addEventListener('click', closeAgent);
  select.addEventListener('change', () => { menu.open = false; choose(select.value); });
  log.addEventListener('toggle', (/** @type {any} */ e) => {   // issue #1065: remember a long message opened by hand (toggle does not bubble, so capture)
    const d = e.target; if (!d?.classList?.contains('chatlong')) return;
    const id = d.dataset.mid; if (id === undefined) return;
    if (!d.open) manualSet().delete(id); else if (id !== newestId) manualSet().add(id);
  }, true);
  input.addEventListener('input', () => { if (current) { drafts[current] = input.value; saveDrafts(); } });
  const askStop = () => { const name = current; confirm(`Stop the ${name} manager's turn?`, 'This sends Escape to its session: it stops what it is doing now and waits for your next message.', 'Stop turn', async () => { if (await post('interrupt')) { note.textContent = 'Interrupted.'; await readOne(name); } }); };
  stop.addEventListener('click', askStop); stopItem.addEventListener('click', () => { menu.open = false; askStop(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && isOpen) tick(); });
  if (list.length) choose(pickManager(list, remembered())); else setEnabled();
  document.body.append(root);
  function drawDecisions() {   // issue #776: the last decisions about the selected manager, plain text rows
    const rows = collapseDecisions(decisionMap[current]).slice(0, 20), on = view === 'decisions' && !agent;
    decisionsBox.replaceChildren(h('p', { class: 'row-meta' }, rows.length ? 'Recent decisions' : 'No decisions yet.'), ...rows.map((x) => h('div', { class: 'row mgr-sub' }, h('span', { class: 'what' }, x.n > 1 ? `${x.text} (x${x.n})` : x.text, h('span', { class: 'row-meta' }, ` ${x.ago}`)))));
    decisionsBox.hidden = !on;
  }
  function setDecisions(map) { decisionMap = map && typeof map === 'object' ? map : {}; drawDecisions(); }
  function setWaiting(map) { const k = JSON.stringify(map || {}); if (k === JSON.stringify(waitingMap)) return; waitingMap = { ...(map || {}) }; drawOptions(); }
  return { button, root, toggle, setNames, setWaiting, setDecisions, current: () => current };
}
