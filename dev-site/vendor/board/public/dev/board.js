// The Dev board's pure rules (issue #386): which chamber a ball is in, its colour and one-word reason, chamber and tube sizing, the hopper and the stats.
// No DOM here: the page (dev.js) draws what these return, and a later step can put physics bodies on the same positions.
export const BALL = 40, GAP = 6, PAD = 12, HEAD = 30, REASON_H = 14, ROW_H = BALL + REASON_H + GAP, HOPPER_H = 44;

export const FULL_CHAMBERS = [
  { id: 'filed', title: 'Filed', small: true }, { id: 'triaged', title: 'Triaged', small: true }, { id: 'plan', title: 'Plan proposed' },
  { id: 'approved', title: 'Approved', tube: true }, { id: 'building', title: 'Building' }, { id: 'pr', title: 'PR' }, { id: 'verifying', title: 'Verifying' },
  { id: 'manual', title: 'Manual testing' }, { id: 'shipped', title: 'Shipped' },
];
export const POC_CHAMBERS = FULL_CHAMBERS.filter((c) => c.id !== 'pr');   // issue #442: the poc stages are the full ones without the PR chamber
// Issue #486: the boxes follow the registry (repos.conf) order; a repo that has a record but no manager block comes after them, in record order.
export const orderRepos = (pipeNames = [], managerNames = []) => [...new Set([...managerNames, ...pipeNames])];
export const chambersFor = (mode) => (mode === 'poc' ? POC_CHAMBERS : FULL_CHAMBERS);

// ---- sizing -------------------------------------------------------------------------------------------------------------------------------
// Balls that fit on one row of a chamber `width` px wide (at least one).
export const perRow = (width, pad = PAD) => Math.max(1, Math.floor((width - 2 * pad + GAP) / (BALL + GAP)));
// Rows a chamber needs: its balls plus `spare` spare rows, never fewer than one so an empty gate is still visible.
export const chamberRows = (count, per, { spare = 1 } = {}) => Math.max(1, Math.ceil(Math.max(0, count) / per) + spare);
export const chamberHeight = (count, width, { spare = 1, extra = 0 } = {}) => HEAD + chamberRows(count, perRow(width), { spare }) * ROW_H + PAD + extra;
// Ball i of a chamber (0-based, in list order): its left/top inside the chamber.
export function ballPos(i, width) { const per = perRow(width); return { x: PAD + (i % per) * (BALL + GAP), y: HEAD + Math.floor(i / per) * ROW_H }; }

// ---- the funnel ---------------------------------------------------------------------------------------------------------------------------
// Every stage chamber is a funnel: straight walls for the body, then walls sloping in to a spout of fixed size with a gate (a flap) at its bottom. Coordinates are inside the chamber, y from its top.
// The body is only as tall as the balls need (a funnel with 0-3 balls is short: they pile in the slope) and grows in steps of one pile row. The same walls are drawn (SVG `path`) and used as the physics
// collision geometry (`walls`, each with its inward normal); `slots` are the pile positions (bottom row first) the static layout uses.
export const SPOUT = 54, SLOPE_H = 64, SPOUT_H = 16, GATE_H = 8, WALL_M = 6, PILE_ROW = BALL + 4, SPARE_BALLS = 1;   // issue #1068: one spare place, so an empty or one-ball stage stays small
function funnelBuild(width, bodyH) {
  const xl = WALL_M, xr = width - WALL_M, cx = width / 2, hs = SPOUT / 2;
  const yBody = HEAD + bodyH, ySlope = yBody + SLOPE_H, ySpout = ySlope + SPOUT_H, height = ySpout + GATE_H + 4;
  const sl = Math.hypot(cx - hs - xl, SLOPE_H), nx = SLOPE_H / sl, ny = -(cx - hs - xl) / sl;   // the left slope's inward normal (right and up)
  const walls = [
    { x1: xl, y1: HEAD, x2: xl, y2: yBody, nx: 1, ny: 0 }, { x1: xl, y1: yBody, x2: cx - hs, y2: ySlope, nx, ny }, { x1: cx - hs, y1: ySlope, x2: cx - hs, y2: ySpout, nx: 1, ny: 0 },
    { x1: xr, y1: HEAD, x2: xr, y2: yBody, nx: -1, ny: 0 }, { x1: xr, y1: yBody, x2: cx + hs, y2: ySlope, nx: -nx, ny }, { x1: cx + hs, y1: ySlope, x2: cx + hs, y2: ySpout, nx: -1, ny: 0 },
    { x1: cx - hs, y1: ySpout, x2: cx + hs, y2: ySpout, nx: 0, ny: -1 },   // the gate, closed
  ];
  // width of the opening at height y (0 below the gate)
  const widthAt = (y) => (y > ySpout ? 0 : y <= yBody ? xr - xl : y <= ySlope ? (xr - xl) + ((y - yBody) / SLOPE_H) * (SPOUT - (xr - xl)) : SPOUT);
  // The centre of a ball of radius r moved to the nearest spot inside the walls.
  const clamp = (c, r) => { const y = Math.min(ySpout - r, Math.max(HEAD + r, c.y)), half = Math.max(0, widthAt(y) / 2 - r * 1.15); return { x: Math.min(cx + half, Math.max(cx - half, c.x)), y }; };
  const path = `M${xl} ${HEAD} V${yBody} L${cx - hs} ${ySlope} V${ySpout} H${cx + hs} V${ySlope} L${xr} ${yBody} V${HEAD}`;
  // pile slots: rows from the spout up, each row as many balls as fit at its height, centred
  const slots = []; let yc = ySlope - BALL / 2 - 2;
  while (yc - BALL / 2 >= HEAD) {
    const half = widthAt(yc) / 2 - (BALL / 2) * 1.2, n = half < 0 ? 0 : Math.floor((2 * half) / (BALL + GAP)) + 1;
    for (let j = 0; j < n; j++) slots.push({ x: cx + (j - (n - 1) / 2) * (BALL + GAP) - BALL / 2, y: yc - BALL / 2 });
    yc -= PILE_ROW;
  }
  return { width, height, bodyH, xl, xr, cx, yBody, ySlope, ySpout, walls, widthAt, clamp, path, slots, gate: { x1: cx - hs, x2: cx + hs, y: ySpout } };
}
// spare = how many empty places the funnel keeps above its balls (0 for the small early stages).
export function funnelGeometry(width, count, { spare = SPARE_BALLS } = {}) {
  const need = Math.max(0, count) + Math.max(0, spare);
  let bodyH = 0, f = funnelBuild(width, bodyH);
  while (f.slots.length < need && bodyH < 4000) { bodyH += PILE_ROW; f = funnelBuild(width, bodyH); }
  return f;
}

// ---- the tube -----------------------------------------------------------------------------------------------------------------------------
// The approved queue is a serpentine tube: run 0 goes left to right, run 1 right to left, and so on down the page. The ball that is built next (rank 1) is at the END of the tube
// (the last slot of the last run), next to the hopper; the empty slots are at the tail. Balls never pass each other: rank k always sits k slots from the end.
// The approved queue is a stack of RAMPS: each is only slightly slanted (RAMP_DY px lower per slot), the next one lies a short gap below (DROP) and runs the other way, so a ball rolls to the end of
// a ramp and drops onto the next one. The path only ever goes down, so the next issue to build (rank 1) is always the lowest ball, at the end of the lowest ramp right above the hopper, and the rank
// numbers rise upward. Ramps = ceil(count / balls per ramp) plus one spare ramp (at the top), never a fixed maximum, so the section is as short as it can be.
export const RAMP_DY = 5, DROP = BALL + 12, REST_DROP = BALL + 4;
export function tubeLayout(count, width) {
  const per = perRow(width, PAD + 8), runs = Math.max(1, Math.ceil(Math.max(0, count) / per) + 1), slots = runs * per, runH = (per - 1) * RAMP_DY + DROP;
  const slotPos = (s) => { const run = Math.floor(s / per), col = s % per; return { run, col, x: PAD + 8 + (run % 2 === 0 ? col : per - 1 - col) * (BALL + GAP), y: HEAD + run * runH + col * RAMP_DY }; };
  const all = Array.from({ length: slots }, (_, i) => slotPos(i));
  const last = all[slots - 1];
  // Rank 1 does not hang over the end of the lowest ramp: it drops into the hopper and rests ON its doors (issue #679). `rest` is that spot, REST_DROP below the end of the ramp (a ball and a gap, so two balls never overlap);
  // the path (`path`) is the ramps plus the rest spot and the balls fill it from the end: rank 1 at the rest spot, rank 2 at the end of the lowest ramp, and so on up.
  const rest = { run: runs - 1, col: per, x: last.x, y: last.y + REST_DROP }, path = [...all, rest];
  const balls = Array.from({ length: Math.max(0, count) }, (_, i) => ({ rank: i + 1, ...path[path.length - 1 - i] }));
  // the ramps drawn under the balls: first slot centre to last slot centre (the drop is the gap between one ramp's end and the next ramp's start)
  const c = (p) => ({ x: p.x + BALL / 2, y: p.y + BALL / 2 });
  const bands = Array.from({ length: runs }, (_, r) => ({ kind: 'run', a: c(all[r * per]), b: c(all[r * per + per - 1]) }));
  return { per, runs, runH, bands, balls, slots: all, path, rest, height: rest.y + HOPPER_H + REASON_H + PAD, hopper: { x: rest.x, y: rest.y, run: runs - 1, side: (runs - 1) % 2 === 0 ? 'right' : 'left' } };
}
// The hopper at the end of the tube: open when the next issue can be built now (a builder slot is free, the governor allows it, nothing it overlaps); otherwise closed with the reason.
export function hopperState({ queued = 0, allow = true, code = null, free = null, waitingOn = null } = {}) {
  if (!queued) return { open: false, reason: 'Empty' };
  if (!allow) return { open: false, reason: `Paused: ${code || 'governor'}` };
  if (waitingOn) return { open: false, reason: `Waiting on #${waitingOn}` };
  if (free !== null && free <= 0) return { open: false, reason: 'Builders busy' };
  return { open: true, reason: 'Open' };
}

// Issue #535: the ONE sentence for a repo's header: why its manager is (not) building. Pure; `clock(iso)` formats a time in the viewer's zone.
export function repoReason({ verdict = null, slots = null, paused = false, pauseReason = null, queued = 0, building = 0, clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) } = {}) {
  const until = verdict?.resumeAt ? ` until ${clock(verdict.resumeAt)}` : '';
  if (paused) return { tone: 'bad', text: `Paused: ${pauseReason || 'by hand'}` };
  if (verdict && !verdict.allow) {
    const c = verdict.code;
    if (c === 'weekly-cap') return { tone: 'bad', text: `Weekly limit reached${until}` };
    if (c === 'pace') return { tone: 'warn', text: `Denied${until || ' for now'}: over the week's pace` };
    if (c === 'session') return { tone: 'warn', text: `Denied${until || ' for now'}: 5-hour session is full` };
    if (c === 'no-data' || c === 'stale') return { tone: 'warn', text: 'No fresh usage reading, so it waits' };
    if (c === 'pi-pressure') return { tone: 'warn', text: `Waiting: the Pi is under pressure${until}` };
    if (c === 'paused') return { tone: 'bad', text: `Paused${until}` };
    return { tone: 'warn', text: `Denied${until}` };
  }
  if (slots && slots.free !== null && slots.free !== undefined && slots.free <= 0 && queued > 0 && !building) {
    return { tone: 'warn', text: slots.tier === 'worst' && slots.holder ? `Waiting for a builder slot: turn held by ${slots.holder}` : `Waiting for a builder slot${slots.why ? ` (${slots.why})` : ''}` };
  }
  if (building) return { tone: 'ok', text: `Building ${building === 1 ? '1 issue' : `${building} issues`}` };
  if (!queued) return { tone: 'ok', text: 'Idle: nothing approved' };
  return null;   // healthy and ready: the page stays quiet
}

// The hopper is a trapdoor split in the middle (issue #679): each of the two doors hangs from its OUTER edge and swings DOWN 90 degrees when open. Angles for CSS `rotate()` (clockwise is positive):
// the left door hinges on its left edge and its free end (the right) goes down with +90; the right door hinges on its right edge and goes down with -90.
export const DOOR_DEG = 90;
export const hopperDoors = (open) => ({ left: open ? DOOR_DEG : 0, right: open ? -DOOR_DEG : 0 });

// ---- colours ------------------------------------------------------------------------------------------------------------------------------
// red (blocks the cycle) > orange (needs Jeremy, blocks nothing) > yellow (waiting on something that is not him) > neutral (Claude working) / green (shipped).
// ctx: { queued (issues approved and waiting), allow (the governor lets builds start) }. Returns { colour, reason } (reason is one word or two).
export function ballState(b, ctx = {}) {
  const flags = b.flags || [], sig = b.pr?.mergeClass === 'significant', stage = b.stage;
  if (stage === 'shipped') return { colour: 'green', reason: 'shipped' };
  if (stage === 'pr' && sig && (ctx.queued || 0) > 0) return { colour: 'red', reason: 'blocking' };
  if (flags.includes('rolled-back')) return { colour: 'red', reason: 'rolled back' };
  if (stage === 'manual') return { colour: 'orange', reason: 'test it' };
  if (flags.includes('needs-info')) return { colour: 'orange', reason: 'question' };
  if (flags.includes('needs-human')) return { colour: 'orange', reason: 'you' };
  if (stage === 'plan') return { colour: 'orange', reason: 'plan' };
  if (stage === 'pr' && sig) return { colour: 'orange', reason: 'review' };
  if (flags.includes('blocked')) return { colour: 'yellow', reason: 'blocked' };
  if (flags.includes('hold')) return { colour: 'yellow', reason: 'hold' };
  if (b.waitingOn) return { colour: 'yellow', reason: `behind #${b.waitingOn}` };
  if (stage === 'approved' && b.rank === 1 && ctx.allow === false) return { colour: 'yellow', reason: 'paused' };
  if (stage === 'pr') return { colour: 'yellow', reason: 'veto' };
  if (stage === 'verifying') return { colour: 'yellow', reason: 'checks' };
  if (stage === 'approved') return { colour: 'neutral', reason: b.rank === 1 ? 'next' : 'queued' };
  if (stage === 'building') return { colour: 'neutral', reason: 'building' };
  if (stage === 'triaged') return { colour: 'neutral', reason: 'to plan' };
  return { colour: 'neutral', reason: 'triage' };
}

// Issue #495: the work-order position Jeremy wrote (~/.claude/work-order.md), shown on the ball: the number, or null for an issue that is not on the list or is already shipped.
export const orderLabel = (b) => (b?.stage !== 'shipped' && b?.stage !== 'manual' && Number.isInteger(b?.order) && b.order > 0 ? String(b.order) : null);
export const orderText = (b) => { const l = orderLabel(b); return l ? `Order ${l}${Number.isInteger(b.orderOf) && b.orderOf >= b.order ? ` of ${b.orderOf}` : ''}` : null; };

// Issue #460: a ball spins while Claude is working on it (building, verifying, or about to be planned) and stops when it waits on Jeremy or on something else.
// The stage and ballState decide: only the neutral / checks reasons of those stages count, so a question, a block, a hold, a paused queue or a significant PR never spins.
const WORKING_REASONS = { building: 'building', verifying: 'checks', triaged: 'to plan' };
export function isWorking(b, ctx = {}) {
  const want = WORKING_REASONS[b.stage]; return Boolean(want) && ballState(b, ctx).reason === want;
}

// Issue #542: the cost line of a ball (the same wording as the ship comment), or null.
export function costText(c) {
  if (!c || (!Number.isFinite(c.five) && !Number.isFinite(c.weekly))) return null;
  const p = (v) => (Number.isFinite(v) ? `${v}%` : 'unknown');
  return `About ${p(c.weekly)} of the week, ${p(c.five)} of the 5-hour session${c.running ? ' so far' : ''}. Approximate: ${c.approx ? 'another build ran at the same time, and ' : ''}your own use is counted too.`;
}

// ---- status text (issue #460) ----------------------------------------------------------------------------------------------------------------
const STAGE_TITLE = Object.fromEntries(FULL_CHAMBERS.map((c) => [c.id, c.title]));
export const agoText = (ms) => { const m = Math.max(0, Math.floor(ms / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
// Issue #776: the "why" lines of the decision log (`status.decisions`, sentences made by the server from fixed codes). Plain text only (shown through textContent or esc()).
export function managerDecision(decisions, now = Date.now()) { const e = decisions?.latest; return e && typeof e.text === 'string' && e.text ? { text: e.text, ago: agoText(now - e.at) } : null; }
export function issueDecision(decisions, n, now = Date.now()) { const e = decisions?.issues?.[n]; return e && typeof e.text === 'string' && e.text ? { text: e.text, ago: agoText(now - e.at) } : null; }
export const recentDecisions = (decisions, now = Date.now()) => (Array.isArray(decisions?.recent) ? decisions.recent : []).filter((e) => e && typeof e.text === 'string' && e.text).map((e) => ({ text: e.text, ago: agoText(now - e.at) }));
// { stage, who, why, last, next } for the ball dialog's Status block: plain sentences. who = Claude | You | Nobody (a clock or a check) | Someone else. `now` is injectable for tests.
export function statusText(b, ctx = {}, now = Date.now()) {
  const st = ballState(b, ctx), flags = b.flags || [], sig = b.pr?.mergeClass === 'significant', rank = b.rank;
  const who = st.colour === 'orange' || st.colour === 'red' ? 'You' : st.colour === 'green' ? 'Nobody' : isWorking(b, ctx) ? 'Claude' : st.colour === 'yellow' ? 'Something else' : 'Claude';
  let why, next;
  if (flags.includes('rolled-back')) { why = 'It was rolled back after a failed check on the running service.'; next = 'Read the issue comment, then ask Claude for a revised plan.'; }
  else if (flags.includes('needs-info')) { why = 'Claude asked a question and waits for your answer.'; next = 'Reply on the issue; Claude continues after that.'; }
  else if (flags.includes('needs-human')) { why = 'A step only you can do is open.'; next = 'Do the steps on the issue, then say so.'; }
  else if (flags.includes('blocked')) { why = 'It is blocked by something outside the loop.'; next = 'Clear the block (see the issue), then remove the label.'; }
  else if (flags.includes('hold')) { why = 'It is on hold.'; next = 'Remove the hold label when it may go on.'; }
  else switch (b.stage) {
    case 'filed': why = 'Filed, not triaged yet.'; next = 'Claude triages it: type, priority and flags.'; break;
    case 'triaged': why = 'Triaged, there is no plan yet.'; next = 'Claude writes the plan.'; break;
    case 'plan': why = 'A plan is proposed and waits for your approval.'; next = 'Approve it, or reply with changes for a new plan.'; break;
    case 'approved':
      why = b.waitingOn ? `Approved, queued behind #${b.waitingOn} (they touch the same files).` : rank === 1 ? (ctx.allow === false ? 'Approved and next, but the budget governor has paused builds.' : 'Approved and next in the queue.') : `Approved, number ${rank ?? '?'} in the queue.`;
      next = b.waitingOn ? `Claude builds it once #${b.waitingOn} is merged.` : rank === 1 ? 'Claude builds it as soon as a builder slot is free.' : 'Claude builds it when the issues before it are done.'; break;
    case 'building': why = 'Claude is building it in its own worktree.'; next = 'Verify it, then open a pull request.'; break;
    case 'pr': why = !b.pr ? 'A pull request is open.' : !b.pr.verified ? 'The PR is open and not verified yet.' : sig ? 'The PR is verified and waits for your merge.' : 'A routine PR: Claude merges it after the veto window.';
      next = sig || !b.pr ? 'Review and merge the PR.' : 'Comment hold on the PR to stop it; otherwise Claude merges it.'; break;
    case 'verifying': why = 'Merged. Claude is checking the running service.'; next = 'Claude closes the issue when the checks pass, and rolls back when they fail.'; break;
    case 'manual': why = 'Shipped, and it needs your manual test.'; next = 'Try it on a device, then press Confirm tested.'; break;
    case 'shipped': why = 'Shipped.'; next = 'Nothing: it is done.'; break;
    default: why = st.reason; next = '';
  }
  const t = sinceOf(b), label = { filed: 'Filed', triaged: 'Triaged', plan: 'Plan proposed', approved: 'Approved', building: 'Build started', pr: 'PR opened', verifying: 'Merged', manual: 'Test requested', shipped: 'Shipped' }[b.stage] || 'Last change';
  return { stage: STAGE_TITLE[b.stage] || b.stage, who, why, last: Number.isFinite(t) ? `${label} ${agoText(now - t)}` : `${label}: time not recorded`, next };
}

// ---- grouping -----------------------------------------------------------------------------------------------------------------------------
// A pushed record -> { chambers: { <id>: [ball] }, queued }. Old records (no `issues`) are rebuilt from current / prs / queue. A ball is
// { number, title, stage, flags, priority, pr, waitingOn, t, rank? }. The approved list keeps its queue order (rank 1 = built next); the others keep the record order.
export function groupBoard(status, mode = status?.mode || 'full') {
  let issues = Array.isArray(status?.issues) && status.issues.length ? status.issues : null;
  if (!issues && status) issues = [
    ...(status.queue || []).map((q) => ({ number: q.number, title: q.title, stage: 'approved', flags: [], t: {} })),
    ...(status.current || []).map((q) => ({ number: q.number, title: q.title, stage: 'building', flags: [], t: {} })),
    ...(status.prs || []).map((q) => ({ number: q.number, title: q.title, stage: 'pr', flags: [], t: {}, pr: { number: q.number, url: q.url, mergeClass: null } }))];
  const out = Object.fromEntries(chambersFor(mode).map((c) => [c.id, []]));
  for (const i of issues || []) {
    const id = i.stage === 'backlog' ? 'filed' : i.stage;   // an old poc record's `backlog` is a filed issue
    (out[id] || (out[id] = [])).push({ ...i });
  }
  if (out.approved) out.approved.forEach((b, k) => { b.rank = k + 1; });
  for (const m of status?.manualTests || []) (out.manual ||= []).push({ number: m.number, title: m.title, stage: 'manual', flags: [], text: m.text, t: { manual: m.since } });
  for (const d of status?.done || []) (out.shipped ||= []).push({ number: d.number, title: d.title, stage: 'shipped', flags: [], url: d.url, cost: d.cost, t: { shipped: d.shippedAt } });
  return { chambers: out, queued: (out.approved || []).length };
}
const STAGE_T = { filed: 'filed', triaged: 'triaged', plan: 'planned', approved: 'approved', building: 'building', pr: 'pr', verifying: 'verifying', manual: 'manual', shipped: 'shipped', backlog: 'filed' };
export const sinceOf = (b) => b.t?.[STAGE_T[b.stage]] ?? null;

// ---- stats --------------------------------------------------------------------------------------------------------------------------------
const DAY = 86400_000;
// Items per chamber, shipped in the last 7 days, the average days from approved to shipped, the oldest wait per chamber, and the PRs waiting for Jeremy and how long.
export function boardStats(status, now = Date.now(), mode = status?.mode || 'full') {
  const g = groupBoard(status, mode), counts = {}, oldest = {};
  for (const [id, list] of Object.entries(g.chambers)) {
    counts[id] = list.length;
    const ts = list.map(sinceOf).filter((x) => Number.isFinite(x)); oldest[id] = ts.length && id !== 'shipped' ? Math.round((now - Math.min(...ts)) / 3600_000) : null;   // hours
  }
  const done = status?.done || [], week = done.filter((d) => Number.isFinite(d.shippedAt) && now - d.shippedAt <= 7 * DAY).length;
  const spans = done.filter((d) => Number.isFinite(d.shippedAt) && Number.isFinite(d.approvedAt) && d.shippedAt >= d.approvedAt).map((d) => (d.shippedAt - d.approvedAt) / DAY);
  const waiting = (g.chambers.pr || []).filter((b) => b.pr?.mergeClass === 'significant' || b.pr?.mergeClass == null), waits = waiting.map(sinceOf).filter((x) => Number.isFinite(x));
  return { counts, oldestHours: oldest, shippedThisWeek: week, avgDaysApprovedToShipped: spans.length ? Math.round((spans.reduce((a, b) => a + b, 0) / spans.length) * 10) / 10 : null,
    prsWaiting: waiting.length, prsOldestHours: waits.length ? Math.round((now - Math.min(...waits)) / 3600_000) : null };
}
export const hoursText = (h) => (h == null ? 'none' : h < 1 ? 'under 1 h' : h < 48 ? `${h} h` : `${Math.round(h / 24)} days`);
// A link to review a PR, only ever to github.com.
export const reviewUrl = (b) => (/^https:\/\/github\.com\//.test(b.pr?.url || '') ? b.pr.url : null);

// ---- actions from the page (issue #392) ---------------------------------------------------------------------------------------------------------
// Which buttons a ball's dialog offers. The worker repeats every check (flags, verified, mergeable), so this only decides what to show.
export const BLOCKS_APPROVE = ['needs-human', 'blocked', 'epic', 'rolled-back'];
export function ballActions(b, ctx = {}) {
  const flags = b.flags || [], out = { approve: false, reply: false, merge: false, mergeNote: null, confirm: false, hold: false, rollback: false };
  if (b.stage === 'plan' && !flags.some((f) => BLOCKS_APPROVE.includes(f))) out.approve = true;
  if (b.stage === 'plan' || flags.includes('needs-info')) out.reply = true;
  if (b.stage === 'pr' && b.pr) {
    if (b.pr.draft) out.mergeNote = 'This PR is a draft.';
    else if (!b.pr.verified) out.mergeNote = 'Not verified yet: the merge stays off until the verified status is on the head commit.';
    else if (!b.pr.mergeable) out.mergeNote = 'GitHub says it cannot be merged yet (behind or conflicting).';
    else out.merge = true;
  }
  if (b.stage === 'pr' && b.pr?.verified && !b.pr.draft && !flags.includes('hold')) out.hold = true;   // issue #541: the veto window's one tap (the worker checks the PR is open)
  if (b.stage === 'verifying' && b.merged?.latest === true) out.rollback = true;   // issue #541: only the latest merge
  if (b.stage === 'manual') out.confirm = true;
  // issue #537: Build now, only when the board says this repo is denied for pace (verdict), the issue is approved and nothing else holds it
  if (b.stage === 'approved' && ctx.paceDenied === true && !b.waiver && !flags.some((f) => ['needs-human', 'needs-info', 'blocked', 'epic', 'hold'].includes(f))) out.paceWaive = true;
  return out;
}
// Plan, PR and ship comments are markdown written by Claude: shown as plain text (the page escapes it), with the markup marks dropped.
export function plainText(md) {
  let t = String(md ?? '').replace(/\r\n/g, '\n');
  // One pass can leave a new comment behind (`<!<!-- x -->-->`), so repeat until the text stops changing (at most 10 passes).
  for (let i = 0; i < 10; i++) { const n = t.replace(/<!--[\s\S]*?-->/g, ''); if (n === t) break; t = n; }
  return t.replace(/<!--|-->/g, '').replace(/^#{1,6}\s+/gm, '').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)')
    .replace(/\*\*|__|`/g, '').replace(/^\s*[-*]\s+/gm, '- ').replace(/\n{3,}/g, '\n\n').trim();
}
// The part of a PR body the dialog shows beyond the summary: its Smoke checks and Merge class sections stay in the text; the Refs line is dropped.
export const prText = (b) => plainText(b.pr?.body || '').replace(/^Refs #\d+\s*$/gm, '').trim();

// Issue #538 (Dev board D): reorder the approved queue. Pure. moveItem returns a new list with the item at `from` moved to `to`; indexAtY says where a pointer at `y` falls among row centres (`mids`, top to bottom).
export function moveItem(list, from, to) {
  const a = [...list]; if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= a.length) return a;
  const t = Math.max(0, Math.min(a.length - 1, to)), [x] = a.splice(from, 1); a.splice(t, 0, x); return a;
}
export function indexAtY(mids, y) { let i = 0; for (let k = 0; k < mids.length; k++) if (y > mids[k]) i = k + 1; return i; }   // the index the dragged row takes among the OTHER rows' centres
// A push or banner link opens `/dev#<repo>/<issue>` or `#<repo>` (issue #681).
export function hashTarget(h) { const m = /^#([A-Za-z0-9._-]{1,40})(?:\/(\d{1,6}))?$/.exec(h || ''); return m ? { repo: m[1].toLowerCase(), n: m[2] || null } : null; }
// Issue #684: the Stop and Retry buttons of a run row are symbols; the words stay as aria-label and title.
export function runButtons(repo, n, esc = (s) => String(s)) {
  const at = `data-repo="${esc(repo)}" data-n="${n}"`;
  return `<button type="button" class="compact secondary run-btn run-stop" ${at} aria-label="Stop builder #${n}" title="Stop builder #${n}">■</button> <button type="button" class="compact secondary run-btn run-retry" ${at} aria-label="Retry builder #${n}" title="Retry builder #${n}">↻</button>`;
}

// Issue #763: the governor's switch. Off (the default) = it only wakes a manager that is up; on = it also starts a manager that is down and has approved work. An old or missing record shows nothing
// (the button is disabled via `dis`). The last few things it did are listed under the buttons.
export const governorButton = (st, dis = '', esc = (s) => String(s)) => (st?.governor ? `<button type="button" class="${st.governor.full ? '' : 'secondary'} governor-power" aria-pressed="${st.governor.full === true}"${dis}>${st.governor.full ? 'Governor: wake + start' : 'Governor: wake only'}</button>` : '');
// Issue #765: the usage pace's next wake, "resumes at <time>" (the worker's single `pace` entry); shown only while it is in the future.
export const resumesText = (st, now = Date.now(), zone = 'America/Los_Angeles') => { const t = st?.governor?.resumesAt; if (!Number.isFinite(t) || t <= now) return ''; return `Resumes at ${new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: zone })} (usage pace)`; };
export const governorActions = (st, esc = (s) => String(s), now = Date.now()) => { const lines = [...(resumesText(st, now) ? [resumesText(st, now)] : []), ...(st?.governor?.actions || [])]; return lines.length ? `<div class="pipe-note" data-governor-actions>${lines.map((a) => esc(a)).join('<br>')}</div>` : ''; };

// Issue #773: what the worker's keeper reports with its heartbeat (record mismatches, stale sessions, behind master) and its two switches (self-restart default ON, end stale sessions default OFF).
// Nothing until a heartbeat carries a report. Buttons and notes are the existing pills and pipe notes.
export function keeperHtml(w, esc = (s) => String(s), lines = () => []) {
  const k = w?.keeper; if (!k) return '';
  const sw = (id, on, label) => `<button type="button" class="${on ? '' : 'secondary'} worker-switch" data-switch="${id}" aria-pressed="${on}">${label}: ${on ? 'ON' : 'OFF'}</button>`;
  return `<div class="filterbar">${sw('selfRestart', k.switches.selfRestart, 'Worker self-restart')}${sw('staleKill', k.switches.staleKill, 'End stale sessions')}</div>${lines(k).map((l) => `<div class="pipe-note${l.tone ? ` ${l.tone}` : ''}">${esc(l.text)}</div>`).join('')}`;
}

// Issue #790: the board's data comes from a cache in the state database. Each issue keeps its OWN fetch time (a partial refresh re-reads only the item a state change named), so there is
// no single "as of" for a repo: the pipe shows the full lookup's time as a small line that turns amber over 2 hours old, `cache: 'down'` says the database did not answer, and an
// item older than the full interval is marked stale (`stale`, set by the record's writer; the ball dialog shows when it was read).
export const FULL_WARN_MS = 2 * 3600_000;
export function fullLookupNote(st, now = Date.now(), zone = 'America/Los_Angeles') {
  if (!st) return null;
  if (st.cache === 'down') return { tone: 'warn', text: 'State database unreachable: the board may be out of date' };
  if (!Number.isFinite(st.fullAt)) return null;
  const hhmm = new Date(st.fullAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
  return { tone: now - st.fullAt > FULL_WARN_MS ? 'warn' : '', text: `full lookup ${hhmm}` };
}
export const fetchedText = (b, now = Date.now()) => (Number.isFinite(b?.fetchedAt) ? `${agoText(now - b.fetchedAt)}${b.stale ? ' (stale)' : ''}` : null);

// Issue #851: the Slots pill and the dialog's lines. `slots.config` is the effective sizing (the state database, then env, then the default), `slots.configSource` says which, `slots.facts` the live reading.
export const slotsButton = (st, dis = '') => (st?.slots?.config ? `<button type="button" class="secondary slots-edit"${dis}>Slots: ${Number(st.slots.slots) || 0} now, ${Number(st.slots.config.minBuilders) > 1 ? `min ${Number(st.slots.config.minBuilders)}, ` : ''}up to ${Number(st.slots.config.maxBuilders) || 0}</button>` : '');
// Issue #880: the GitHub budgets. `ghLimit` = { graphql: { remaining, limit, resetAt }, rest, refused?: { kind, resetAt }, syncedAt? } (ms). One line: "graphql 4695/5000, rest 4999/5000, resets 18:47 · mirror synced 2 h ago";
// a live refusal is a warning that says WHEN it ends. Pure; null when the record has nothing.
export function ghLimitLine(st, now = Date.now(), zone = 'America/Los_Angeles') {
  const g = st?.ghLimit; if (!g) return null;
  const clock = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
  const part = (n, b) => (b && Number.isFinite(b.remaining) && Number.isFinite(b.limit) ? `${n} ${b.remaining}/${b.limit}` : null);
  const budgets = [part('graphql', g.graphql), part('rest', g.rest)].filter(Boolean).join(', ');
  const reset = [g.graphql, g.rest].map((b) => b?.resetAt).filter((t) => Number.isFinite(t) && t > now).sort((a, c) => a - c)[0];
  const parts = [budgets ? `${budgets}${reset ? `, resets ${clock(reset)}` : ''}` : null, Number.isFinite(g.syncedAt) ? `mirror synced ${agoText(now - g.syncedAt)}` : 'mirror not synced yet'].filter(Boolean);
  // Issue #908: a refusal is no longer a stop. Reads use REST and the cache and writes fall back to REST; the line only says so.
  if (g.refused && Number.isFinite(g.refused.resetAt) && g.refused.resetAt > now) return { tone: 'warn', text: `GraphQL refused until ${clock(g.refused.resetAt)}, using REST and the cache · ${parts.join(' · ')}` };
  if (g.throttled) return { tone: 'warn', text: `GraphQL over 60% of the hour, writes use REST · ${parts.join(' · ')}` };
  const low = [g.graphql, g.rest].some((b) => b && b.limit > 0 && b.remaining / b.limit < 0.1);
  return { tone: low ? 'warn' : '', text: parts.join(' · ') };
}
export const ghSyncButton = (st, dis = '') => (st?.ghLimit ? `<button type="button" class="secondary gh-sync"${dis}>Sync GitHub</button>` : '');
// Issue #881: the manager row's task count ("1 live, 0 stale"); null when the record has none.
/**
 * @param {{ live: number, stale: number } | null | undefined} tasks
 * @returns {{ text: string, tone: string } | null}
 */
export const tasksLine = (tasks) => (tasks && Number.isFinite(tasks.live) && Number.isFinite(tasks.stale) ? { text: `${tasks.live} live, ${tasks.stale} stale`, tone: tasks.stale ? 'warn' : '' } : null);
// Issue #876: the machine's own load, one line next to the slot count (the worker's watch sweep keeps the stray watchers down).
export const processesLine = (st) => {
  const p = st?.processes; if (!p) return '';
  const gb = p.managerMb >= 1024 ? `${(p.managerMb / 1024).toFixed(1)} GB` : `${p.managerMb} MB`, n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  return `${n(p.managers, 'manager', 'managers')} ${gb}, ${n(p.watches, 'watch', 'watches')}, ${n(p.strays, 'stray watcher', 'stray watchers')}${p.killedToday ? `, ${p.killedToday} ended today` : ''}${p.dryRun ? ' (the sweep only logs for now)' : ''}`;
};
export const slotsReading = (st) => {
  const f = st?.slots?.facts || {}, parts = [];
  if (Number.isFinite(f.availGb)) parts.push(`${f.availGb.toFixed(1)} GB available`);
  if (Number.isFinite(f.load5)) parts.push(`load ${f.load5.toFixed(1)}`);
  if (Number.isFinite(st?.slots?.running)) parts.push(`${st.slots.running} running`);
  if (Number.isFinite(st?.slots?.slots)) parts.push(`${st.slots.slots} slot${st.slots.slots === 1 ? '' : 's'} now`);
  return parts.join(' · ');
};
