// A small, safe Markdown renderer for the news briefings (browser + Node, no DOM, no dependency). Every character is escaped first or as it is
// copied; the ONLY markup it can produce is the fixed set below, so HTML, scripts and odd URLs in a briefing (which came from the web) are text.
//   inline: **bold**, *italic*, _italic_, `code`, [text](http(s)://...) and bare http(s):// addresses (links open in a new tab, noopener noreferrer)
//   blocks: # to ###### headings, nested bullet (-, *, +) and numbered (1. / 1)) lists by indent, > blockquotes, --- rules, ``` fences,
//           | pipe | tables (in a scrollable wrapper), paragraphs (line breaks kept); anything else is plain escaped text.
//   renderMarkdown(md, { streaming: true }) keeps a table at the end that has no row yet as plain text (a reply still being written).
//   renderMarkdown(md, { toc: true }) also adds a collapsed "Contents" list built from the headings (h1-h3) when there are four or more.
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const A = (url, label) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
const INLINE = /`([^`\n]+)`|(!?)\[\[([^\]\n]+)\]\]|\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)|\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*|(?<![\w*])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?![*\w])|(?<!\w)_([^\s_](?:[^_\n]*?[^\s_])?)_(?!\w)|(https?:\/\/[^\s<>]+)/g;
let wikiHtml = null;   // set by renderMarkdown for the length of one render
export function inline(text, depth = 0) {
  text = String(text ?? '');
  let out = '', last = 0, m;
  const re = new RegExp(INLINE.source, 'g');   // its own lastIndex: the bold/italic recursion must not reset ours
  while ((m = re.exec(text))) {
    out += esc(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1] != null) out += `<code>${esc(m[1])}</code>`;
    else if (m[3] != null) out += wikiHtml ? wikiHtml(m[3].trim(), m[2] === '!') : esc(m[0]);   // [[Title]] / ![[Title]]: the caller says what it becomes (notes, Bible references)
    else if (m[5] != null) out += A(m[5], esc(m[4] || m[5]));
    else if (m[6] != null) out += depth < 3 ? `<strong>${inline(m[6], depth + 1)}</strong>` : esc(m[0]);
    else if (m[7] != null || m[8] != null) out += depth < 3 ? `<em>${inline(m[7] ?? m[8], depth + 1)}</em>` : esc(m[0]);
    else {
      const url = m[9].replace(/[.,;:!?)\]'"]+$/, '');
      out += A(url, esc(url)) + esc(m[9].slice(url.length));
    }
  }
  return out + esc(text.slice(last));
}
/** One line's inline Markdown as html (bold, italic, code, links, [[wiki]] through `wiki(inner, embed)`), for the live editor's drawn lines. */
export function renderInline(text, wiki = null) {
  wikiHtml = typeof wiki === 'function' ? wiki : null;
  try { return inline(text); } finally { wikiHtml = null; taskBtn = false; }
}
// Heading text without any Markdown, for the table of contents (so there is never a link inside a link).
const plain = (t) => esc(String(t).replace(/\[([^\]\n]*)\]\(https?:\/\/[^\s)]+\)/g, '$1').replace(/[`*]/g, '').replace(/(^|\W)_|_(?=\W|$)/g, '$1').trim());

const HR = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const SEP = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
// A table row's cells: split on | except an escaped \| and a | inside `code`; a \| shows as |.
const cells = (l) => {
  l = l.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1');
  const out = []; let cur = '', code = false;
  for (let k = 0; k < l.length; k++) {
    const c = l[k];
    if (c === '\\' && l[k + 1] === '|') { cur += '|'; k++; continue; }
    if (c === '`') code = !code;
    if (c === '|' && !code) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
};
// Column alignment from the separator row (:--- left, :---: centre, ---: right) as a class, never an inline style.
const aligns = (l) => cells(l).map((c) => (/^:-+:$/.test(c) ? ' class="al-c"' : /^-+:$/.test(c) ? ' class="al-r"' : ''));
const indentOf = (s) => s.replace(/\t/g, '    ').length;

let streamingMd = false;                                                        // renderMarkdown(md, { streaming: true }): a table at the very end that has no row yet stays plain text (issue #695)
// One table starting at lines[i] (header, separator, rows) as { html, next }, or null. `indented` = inside a list item: every row must be indented and not a list item.
// While streaming, a table whose header and separator are the end of the text (no row yet) is not a table yet.
function tableAt(lines, i, indented) {
  const line = lines[i].replace(/\s+$/, '');
  if (!line.includes('|') || i + 1 >= lines.length || !SEP.test(lines[i + 1]) || !lines[i + 1].includes('-')) return null;
  const head = cells(line), al = aligns(lines[i + 1]); let j = i + 2; const rows = [];
  while (j < lines.length && lines[j].trim() && lines[j].includes('|') && (!indented || (/^\s/.test(lines[j]) && !ITEM.test(lines[j])))) rows.push(cells(lines[j++]));
  if (streamingMd && !rows.length && lines.slice(j).every((l) => !l.trim())) return null;
  return { next: j, html: `<div class="tablewrap"><table><thead><tr>${head.map((c, k) => `<th${al[k] || ''}>${inline(c)}</th>`).join('')}</tr></thead><tbody>${
    rows.map((r) => `<tr>${head.map((_, k) => `<td${al[k] || ''}>${inline(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` };
}

let taskBtn = false;                                                            // renderMarkdown(md, { tasks: true }): the task boxes are buttons that carry their source line (Notes, issue #529)
function blocks(lines, heads, abs = false) {
  const html = []; let para = [];
  const flush = () => { if (para.length) { html.push(`<p>${para.map((l) => inline(l.trim())).join('<br>')}</p>`); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+$/, '');
    if (!line.trim()) { flush(); continue; }
    let m;
    if ((m = /^\s{0,3}(`{3,}|~{3,})/.exec(line))) {                         // fenced code: verbatim, escaped
      flush(); const body = []; i++;
      while (i < lines.length && !lines[i].trim().startsWith(m[1])) body.push(lines[i++]);
      html.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`); continue;
    }
    if ((m = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/.exec(line))) {
      flush(); const lvl = m[1].length, tag = Math.min(lvl + 1, 6), id = `h-${heads.length + 1}`;
      if (lvl <= 3) heads.push({ id, lvl, text: plain(m[2]) });
      html.push(`<h${tag}${lvl <= 3 ? ` id="${id}"` : ''}>${inline(m[2])}</h${tag}>`); continue;
    }
    if (HR.test(line)) { flush(); html.push('<hr>'); continue; }
    if (/^\s{0,3}>/.test(line)) {                                             // blockquote: the stripped lines are rendered again as blocks
      flush(); const q = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) q.push(lines[i++].replace(/^\s{0,3}>\s?/, ''));
      i--; html.push(`<blockquote>${blocks(q, [], false)}</blockquote>`); continue;
    }
    if (line.includes('|')) {                                                 // table
      const t = tableAt(lines, i, false);
      if (t) { flush(); html.push(t.html); i = t.next - 1; continue; }
    }
    if (ITEM.test(line)) {                                                    // list (nested by indent)
      flush(); const stack = []; const parts = [];
      const open = (ind, ord) => { parts.push(ord ? '<ol>' : '<ul>'); stack.push({ ind, ord }); };
      for (; i < lines.length; i++) {
        const l = lines[i].replace(/\s+$/, '');
        if (!l.trim()) {                                                       // a blank line keeps the list only if another item follows
          let j = i + 1; while (j < lines.length && !lines[j].trim()) j++;
          if (j < lines.length && ITEM.test(lines[j]) && !HR.test(lines[j])) continue;
          break;
        }
        const it = ITEM.exec(l);
        if (it && !HR.test(l)) {
          const ind = indentOf(it[1]), ord = /\d/.test(it[2][0]);
          if (!stack.length) open(ind, ord);
          else if (ind > stack[stack.length - 1].ind) open(ind, ord);
          else {
            while (stack.length > 1 && ind < stack[stack.length - 1].ind) { parts.push('</li>', stack.pop().ord ? '</ol>' : '</ul>'); }
            const top = stack[stack.length - 1];
            parts.push('</li>');
            if (top.ord !== ord) { parts.push(top.ord ? '</ol>' : '</ul>'); stack.pop(); open(ind, ord); }
          }
          const task = /^\[( |x|X)\]\s+(.*)$/.exec(it[3]);                      // - [ ] / - [x]: a task item
          const box = task && taskBtn && abs ? `<button type="button" class="box" role="checkbox" aria-checked="${task[1] !== ' '}" aria-label="Done" data-line="${i}">${task[1] === ' ' ? '☐' : '☑'}</button>` : task ? `<span class="box" aria-hidden="true">${task[1] === ' ' ? '☐' : '☑'}</span>` : '';
          parts.push(task ? `<li class="task${task[1] === ' ' ? '' : ' done'}">${box} ${inline(task[2])}` : `<li>${inline(it[3])}`);
        } else if (/^\s+\S/.test(l) && !/^\s*(#|>|```)/.test(l)) {
          const t = l.includes('|') ? tableAt(lines, i, true) : null;          // a table in the item
          if (t) { parts.push(t.html); i = t.next - 1; } else parts.push(`<br>${inline(l.trim())}`);   // indented continuation of the item
        }
        else break;
      }
      i--;
      while (stack.length) parts.push('</li>', stack.pop().ord ? '</ol>' : '</ul>');
      html.push(parts.join('')); continue;
    }
    para.push(line);
  }
  flush();
  return html.join('\n');
}

//   opts.wiki(inner, embed) -> html makes [[inner]] / ![[inner]] (the caller escapes what it prints); without it they stay plain text.
export function renderMarkdown(md, opts = {}) {
  const heads = [];
  wikiHtml = typeof opts.wiki === 'function' ? opts.wiki : null;
  let body;
  try { taskBtn = Boolean(opts.tasks); streamingMd = Boolean(opts.streaming); body = blocks(String(md ?? '').split('\n'), heads, true); } finally { wikiHtml = null; streamingMd = false; }
  if (!opts.toc || heads.length < 4) return body;
  const toc = `<details class="toc"><summary>Contents</summary><ul>${heads.map((h) => `<li class="toc${h.lvl}"><a href="#${h.id}">${h.text}</a></li>`).join('')}</ul></details>`;
  return `${toc}\n${body}`;
}
