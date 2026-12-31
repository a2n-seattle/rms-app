// The chat message renderer, shared by the Local chat panel (chat.js) and the Dev board's Manager panel (public/dev/manager-chat.js, issue #507) so the two cannot drift.
// Classic script (no imports): it sets window.LifeChatRender = { h, linkify, messageNode }. A message is { role: 'me' | 'error' | 'bot', text, actions: [{ label, ok, write }] }
// (a live bot message has `steps`); messageNode(m, { collapseAt }) returns its DOM node in the .chatmsg / .chataction classes of the design catalogue.
(function () {
  const h = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) { if (v === null || v === undefined || v === false) continue; if (k === 'class') n.className = v; else if (k.startsWith('on')) n[k] = v; else n.setAttribute(k, v === true ? '' : v); }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return n;
  };

  // Links in what the chat writes become clickable: [text](https://…) shows the text, a bare https://… shows the address (trailing punctuation stays outside); http/https only, opened in a new tab.
  const MD_LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"')\]]+)/g;
  const linkify = (text) => {
    const out = []; let at = 0, m;
    const a = (url, label) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label);
    MD_LINK.lastIndex = 0;
    while ((m = MD_LINK.exec(String(text)))) {
      if (m.index > at) out.push(String(text).slice(at, m.index));
      if (m[1]) out.push(a(m[2], m[1]));
      else { const tail = /[.,;:!?]+$/.exec(m[3]), url = tail ? m[3].slice(0, tail.index) : m[3]; out.push(a(url, url)); if (tail) out.push(tail[0]); }
      at = m.index + m[0].length;
    }
    if (at < String(text).length) out.push(String(text).slice(at));
    return out;
  };

  // What a bot writes: ```fenced``` blocks become <pre><code>, `inline code` becomes <code>, the rest gets its links (issue #575). Pure DOM, never innerHTML.
  const inline = (text) => String(text).split(/(`[^`\n]+`)/).flatMap((part) => (/^`[^`\n]+`$/.test(part) ? [h('code', {}, part.slice(1, -1))] : linkify(part)));
  const rich = (text) => {
    const out = [], re = /```[^\n]*\n?([\s\S]*?)```/g; let at = 0, m;
    const s = String(text);
    while ((m = re.exec(s))) { if (m.index > at) out.push(...inline(s.slice(at, m.index))); out.push(h('pre', { class: 'chatcode' }, h('code', {}, m[1].replace(/\n$/, '')))); at = m.index + m[0].length; }
    if (at < s.length) out.push(...inline(s.slice(at)));
    return out;
  };
  // Markdown (issue #687): what a bot writes goes through shared/markdown.js (escapes first, a fixed tag set), then the HTML string is parsed in an inert <template> and copied
  // through an allowlist walker, so no raw text ever reaches innerHTML and anything off the list becomes its text. User messages stay plain text.
  const OK = new Set(['P', 'BR', 'STRONG', 'EM', 'CODE', 'PRE', 'A', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'HR', 'DIV', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'DETAILS', 'SUMMARY', 'H2', 'H3', 'H4', 'H5', 'H6', 'SPAN', 'BUTTON']);
  const CLASSES = new Set(['tablewrap', 'al-c', 'al-r', 'task', 'done', 'box', 'toc']);
  const copy = (src) => {
    const out = [];
    for (const n of src.childNodes) {
      if (n.nodeType === 3) { out.push(document.createTextNode(n.nodeValue)); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName;
      if (!OK.has(tag) || tag === 'BUTTON' || tag === 'SPAN' && !n.classList.contains('box')) { out.push(document.createTextNode(n.textContent)); continue; }
      const el = document.createElement(tag.toLowerCase());
      for (const c of n.classList) if (CLASSES.has(c)) el.classList.add(c);
      if (tag === 'PRE') el.classList.add('chatcode');
      if (tag === 'A') {
        const href = n.getAttribute('href') || '';
        if (!/^https?:\/\//i.test(href)) { out.push(document.createTextNode(n.textContent)); continue; }
        el.setAttribute('href', href); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer');
      }
      el.append(...copy(n));
      out.push(el);
    }
    return out;
  };
  let md = null;   // shared/markdown.js, loaded once; until then (or if it fails) the small renderer below draws the message
  const ready = import('/shared/markdown.js').then((m) => { md = m; window.dispatchEvent(new Event('lifechat-markdown')); }).catch(() => {});
  const markdown = (text, streaming = false) => {
    const t = document.createElement('template');
    t.innerHTML = md.renderMarkdown(String(text), { streaming });   // escaped, fixed-tag HTML from our own renderer
    return [h('div', { class: 'chatmd' }, copy(t.content))];
  };
  const render = (text, streaming = false) => (md ? markdown(text, streaming) : rich(text));

  // A long message folds into a closed <details> (opts.collapseAt characters) so a log of long turns stays scannable.
  const body = (text, opts) => {
    if (!opts?.collapseAt || String(text).length <= opts.collapseAt) return h('div', {}, render(text));
    const first = String(text).split('\n').find((l) => l.trim()) || '';
    return h('details', { class: 'chatlong', open: opts.open ? '' : null }, h('summary', {}, `${first.length > 90 ? `${first.slice(0, 90)}…` : first} (${String(text).length} characters)`), h('div', {}, render(text)));
  };

  const messageNode = (m, opts) => {
    if (m.role === 'me') return h('div', { class: 'chatmsg me' }, m.text);
    if (m.role === 'error') return h('div', { class: 'chatmsg err', role: 'alert' }, m.text);
    if (m.live) return h('div', { class: 'chatmsg bot live' },
      (m.steps || []).map((x) => (x.kind === 'text' ? h('div', { class: 'chataside' }, render(x.text, true)) : h('div', { class: `chataction ${x.ok ? 'ok' : 'bad'}${x.write ? ' write' : ''}` }, `${x.ok ? '✓' : '✕'} ${x.label}`))),
      h('div', { class: 'chatthinking' }, m.text));
    return h('div', { class: 'chatmsg bot' },
      (m.actions || []).length ? h('ul', { class: 'chatacts' }, m.actions.map((a) => h('li', { class: `chataction ${a.ok ? 'ok' : 'bad'}${a.write ? ' write' : ''}` }, `${a.ok ? '✓' : '✕'} ${a.label}`))) : null,
      m.text ? body(m.text, opts) : null);
  };

  // The one "Thinking" line (issue #877), shared by the Local chat and the Dev board's Managers panel so the two cannot drift: the dots move one step per sign of life (beats), and after 8 s with
  // no news it says so. `detail` is an optional second small line (what it is working on). No timer here: the caller decides when it redraws.
  const NO_NEWS_MS = 8000;
  const thinkingLabel = (beats = 0, silentMs = 0) => (silentMs > NO_NEWS_MS ? `Thinking… no news for ${Math.round(silentMs / 1000)} s` : `Thinking${'.'.repeat((Math.max(0, beats) % 3) + 1)}`);
  const thinkingNode = (label, detail = '') => h('div', { class: 'chatmsg bot live' }, h('div', { class: 'chatthinking' }, label), detail ? h('div', { class: 'chataction' }, detail) : null);

  window.LifeChatRender = { h, linkify, rich, messageNode, thinkingLabel, thinkingNode, ready };
})();
