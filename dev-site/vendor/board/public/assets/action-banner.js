// In-page alerts for Dev board action items (issue #394, in-app only: nothing arrives when the app is closed). watchNotifications() re-reads /api/notifications every 45 s while the page is
// visible (never while hidden) and on every return to the tab; a NEW item of a kind the viewer switched on (Settings, all off by default) raises an .alert banner, flashes the tab title and,
// when the sound switch is on and the page has had one tap, plays a soft tone. Quiet hours 22:00-08:00 and the 15-minute orange batch are in shared/action-items.js. Prefs live in this browser only.
import { toAnnounce, bannerText, KINDS } from '/shared/action-items.js';
const KEY = 'life.notify.v1', EVERY = 45_000;
export const loadPrefs = () => { try { const p = JSON.parse(localStorage.getItem(KEY) || '{}'); return { kinds: p.kinds || {}, sound: p.sound === true, announced: p.announced || [], lastOrangeAt: p.lastOrangeAt || 0 }; } catch { return { kinds: {}, sound: false, announced: [], lastOrangeAt: 0 }; } };
export const savePrefs = (p) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private window: switches just do not stick */ } };
// Turning a kind on must not announce what is already waiting: those items count as announced.
export const setKind = (kind, on, items = []) => { const p = loadPrefs(); p.kinds[kind] = on; if (on) p.announced = [...new Set([...p.announced, ...items.filter((x) => x.kind === kind).map((x) => x.key)])]; savePrefs(p); };
export const setSound = (on) => { const p = loadPrefs(); p.sound = on; savePrefs(p); };

let tapped = false, ctx = null; const baseTitle = document.title;
addEventListener('pointerdown', () => { tapped = true; }, { once: true });
function chime() { try { ctx ||= new AudioContext(); const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 660; g.gain.value = 0.04; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.18); } catch { /* no audio */ } }
function banner(show) {
  let box = document.getElementById('action-banner');
  if (!box) { box = document.createElement('div'); box.id = 'action-banner'; box.className = 'alert'; box.setAttribute('role', 'status'); (document.querySelector('h1') || document.body).before(box); }
  const link = document.createElement('a'); link.href = show.length === 1 ? `/dev#${show[0].repo || 'jyau-life'}${show[0].issue ? `/${show[0].issue}` : ''}` : '/dev'; link.textContent = bannerText(show);
  const ok = document.createElement('button'); ok.type = 'button'; ok.className = 'secondary compact'; ok.textContent = 'Dismiss';
  ok.addEventListener('click', () => { box.remove(); document.title = baseTitle; });
  box.replaceChildren(link, ' ', ok); box.dataset.red = show.some((x) => x.severity === 'red') ? '1' : '0';
  document.title = `(${show.length}) ${baseTitle}`;
}
// onData(n) gets every /api/notifications answer (Home draws its badges from it). Returns a stop function.
export function watchNotifications(onData, { api = (u) => fetch(u).then((r) => (r.ok ? r.json() : Promise.reject(r.status))), every = EVERY, now = () => new Date() } = {}) {
  let timer = null;
  const tick = async () => {
    if (document.visibilityState !== 'visible') return;
    let n; try { n = await api('/api/notifications'); } catch { return; }
    onData?.(n);
    const prefs = loadPrefs(), items = n?.dev?.items || [], { show } = toAnnounce(items, prefs, now());
    prefs.announced = [...new Set([...prefs.announced.filter((k) => items.some((x) => x.key === k)), ...show.map((x) => x.key)])];   // keys that left the list are forgotten, so a return announces again
    if (show.some((x) => x.severity === 'orange')) prefs.lastOrangeAt = now().getTime();
    savePrefs(prefs);
    if (show.length) { banner(show); if (prefs.sound && tapped) chime(); }
  };
  const arm = () => { clearInterval(timer); timer = setInterval(tick, every); };
  const onVis = () => { if (document.visibilityState === 'visible') { tick(); arm(); } };
  document.addEventListener('visibilitychange', onVis); tick(); arm();
  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVis); };
}
export { KINDS };
