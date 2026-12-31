// Issue #925: the parts the Local chat (chat.js) and the Dev board's Managers panel (public/dev/manager-chat.js) share, so the two cannot drift. An ES module (typed, formatted); the message
// renderer itself stays in chat-render.js. Pure rules first (follow the bottom, the jump button, the composer's keys and height, the visible-area fit, drafts, the send queue, a sent
// message that is not in the transcript yet), then the small DOM pieces built on them (composer, jump button, queued bubble, header menu).

export const NEAR_PX = 60;
export const MAX_LINES = 5;
/** The worker takes one message per 2 s per manager (modules/system/managerchat.js), so queued sends keep this gap. */
export const SEND_GAP_MS = 2100;
export const PENDING_MS = 10 * 60_000;
export const VIA_INBOX_MS = 180_000;

/** @typedef {{ scrollHeight: number, scrollTop: number, clientHeight: number }} Scroller */
/** @typedef {{ arrived: () => void, update: () => void }} JumpLike */
/** @typedef {{ id: number, text: string, state: "waiting" | "running", name?: string }} QueueItem */
/** @typedef {{ text: string, at: number, base?: number, viaInbox?: boolean }} PendingMessage */
/** @typedef {{ state?: string, turns?: { role: string, text: string }[] } | null | undefined} ManagerRead */

/**
 * @param {Scroller} log
 * @returns {number} the pixels between the visible bottom and the end of the log
 */
export const distanceFromBottom = (log) => log.scrollHeight - log.scrollTop - log.clientHeight;

/**
 * @param {Scroller} log
 * @returns {boolean} true within NEAR_PX of the bottom
 */
export const isNear = (log) => distanceFromBottom(log) < NEAR_PX;

/**
 * Follow the bottom only when you were already near it, or on the first draw of a conversation; never when you scrolled up to read.
 * @param {{ near: boolean, first?: boolean }} state
 * @returns {boolean}
 */
export const shouldFollow = ({ near, first = false }) => near || first;

/**
 * The jump button: shown only when you are away from the bottom; "New" only when something arrived while you were up.
 * @param {{ distance: number, arrived?: boolean }} state
 * @returns {{ visible: boolean, fresh: boolean }}
 */
export const jumpState = ({ distance, arrived = false }) => ({
    visible: distance >= NEAR_PX,
    fresh: arrived && distance >= NEAR_PX,
});

/**
 * The text box's height: its content, at most MAX_LINES lines, then it scrolls inside itself.
 * @param {number} scrollHeight
 * @param {number} lineHeight
 * @param {number} [padding]
 * @param {number} [maxLines]
 * @returns {number}
 */
export const growHeight = (scrollHeight, lineHeight, padding = 0, maxLines = MAX_LINES) =>
    Math.min(scrollHeight, Math.ceil(lineHeight * maxLines + padding));

/** Pixels of tolerance when deciding whether there is more to scroll (sub-pixel scroll positions). */
export const FADE_TOLERANCE_PX = 2;

/**
 * Which edges of a scroller fade (issue #1004): the top where content is hidden above, the bottom where content is hidden below, each on its own; none when it does not overflow.
 * @param {number} scrollTop
 * @param {number} clientHeight
 * @param {number} scrollHeight
 * @returns {{ top: boolean, bottom: boolean }}
 */
export function fadeState(scrollTop, clientHeight, scrollHeight) {
    if (scrollHeight - clientHeight <= FADE_TOLERANCE_PX) return { top: false, bottom: false };
    return {
        top: scrollTop > FADE_TOLERANCE_PX,
        bottom: scrollHeight - scrollTop - clientHeight > FADE_TOLERANCE_PX,
    };
}

/**
 * Which sideways edges of a scroller fade (issue #1006): the left where content is hidden to the left, the right where it is hidden to the right, each on its own.
 * @param {number} scrollLeft
 * @param {number} clientWidth
 * @param {number} scrollWidth
 * @returns {{ left: boolean, right: boolean }}
 */
export function fadeStateX(scrollLeft, clientWidth, scrollWidth) {
    const s = fadeState(scrollLeft, clientWidth, scrollWidth);
    return { left: s.top, right: s.bottom };
}

/**
 * Keep the data-fade-top / data-fade-bottom marks of a .scrollfade element in step with its scroll position (CSS draws the fade). Events only: scroll, a size change, a content change; no timer.
 * With `both` (a box that scrolls sideways too, issue #1006) data-fade-left / data-fade-right follow the same way.
 * @param {HTMLElement} node
 * @param {{ both?: boolean }} [opts]
 * @returns {(() => void) & { stop: () => void }} re-measure now (call it after changing the node's height or text by hand); `.stop()` unbinds and clears the marks
 */
export function bindScrollFade(node, opts = {}) {
    const update = /** @type {(() => void) & { stop: () => void }} */ (
        () => {
            const s = fadeState(node.scrollTop, node.clientHeight, node.scrollHeight);
            node.toggleAttribute("data-fade-top", s.top);
            node.toggleAttribute("data-fade-bottom", s.bottom);
            if (!opts.both) return;
            const x = fadeStateX(node.scrollLeft, node.clientWidth, node.scrollWidth);
            node.toggleAttribute("data-fade-left", x.left);
            node.toggleAttribute("data-fade-right", x.right);
        }
    );
    node.addEventListener("scroll", update, { passive: true });
    node.addEventListener("input", update);
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    resize?.observe(node);
    const mutation = typeof MutationObserver !== "undefined" ? new MutationObserver(update) : null;
    mutation?.observe(node, { childList: true, subtree: true });
    update.stop = () => {
        node.removeEventListener("scroll", update);
        node.removeEventListener("input", update);
        resize?.disconnect();
        mutation?.disconnect();
        node.removeAttribute("data-fade-top");
        node.removeAttribute("data-fade-bottom");
        node.removeAttribute("data-fade-left");
        node.removeAttribute("data-fade-right");
    };
    update();
    return update;
}

/**
 * Return is a new line; only Cmd/Ctrl+Return sends, never while an input method is composing.
 * @param {{ key: string, metaKey?: boolean, ctrlKey?: boolean, isComposing?: boolean }} e
 * @returns {boolean}
 */
export const sendKey = (e) =>
    e.key === "Enter" && Boolean(e.metaKey || e.ctrlKey) && !e.isComposing;

/**
 * @typedef {object} ListEdit
 * @property {string} text the whole text after the edit
 * @property {number} caret where the caret goes
 * @property {number} from start of the replaced span in the OLD text
 * @property {number} to end of the replaced span in the OLD text
 * @property {string} insert what replaces that span
 */

const LIST_ITEM = /^([ \t]*)(\d+)([.)])([ \t]+)(.*)$/;

/**
 * Return in a numbered list (issue #1050): the next line starts with the next number and the items after it in the same list are renumbered; Return on an item that holds only its number ends the list. A list is the run of consecutive lines with the same indent and a `1.` or `1)` marker.
 * @param {string} text
 * @param {number} start selection start
 * @param {number} end selection end
 * @returns {ListEdit | null} null when the caret is not in a list item (the browser's own new line)
 */
export function continueList(text, start, end) {
    if (start !== end) return null;
    const lineStart = text.lastIndexOf("\n", start - 1) + 1;
    const nl = text.indexOf("\n", start);
    const lineEnd = nl === -1 ? text.length : nl;
    const m = LIST_ITEM.exec(text.slice(lineStart, lineEnd));
    if (!m) return null;
    const [, indent, digits, mark, gap, rest] = m;
    // inside the indent, the number or the marker: a plain new line
    if (start - lineStart < indent.length + digits.length + mark.length + 1) return null;
    if (rest.trim() === "") {
        return {
            text: text.slice(0, lineStart) + text.slice(lineEnd),
            caret: lineStart,
            from: lineStart,
            to: lineEnd,
            insert: "",
        };
    }
    let number = Number(digits) + 1;
    const head = `\n${indent}${number}${mark}${gap.charAt(0)}`;
    const after = text.slice(start, lineEnd);
    let tail = "";
    let to = lineEnd;
    let pos = lineEnd;
    while (pos < text.length) {
        const nextEnd = text.indexOf("\n", pos + 1);
        const stop = nextEnd === -1 ? text.length : nextEnd;
        const n = LIST_ITEM.exec(text.slice(pos + 1, stop));
        if (!n || n[1] !== indent) break;
        number += 1;
        tail += `\n${indent}${number}${n[3]}${n[4]}${n[5]}`;
        to = stop;
        pos = stop;
    }
    const insert = head + after + tail;
    return {
        text: text.slice(0, start) + insert + text.slice(to),
        caret: start + head.length,
        from: start,
        to,
        insert,
    };
}

/**
 * Applies a list edit to a text box as ONE undo step where the browser allows it, and tells the page (input event) so the box grows and a draft is kept.
 * @param {HTMLTextAreaElement} input
 * @param {ListEdit} edit
 * @returns {void}
 */
function applyListEdit(input, edit) {
    input.setSelectionRange(edit.from, edit.to);
    const done = document.execCommand("insertText", false, edit.insert);
    if (!done || input.value !== edit.text) {
        input.value = edit.text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    input.setSelectionRange(edit.caret, edit.caret);
}

/**
 * The phone panel's box from the visual viewport: the top rounded down and the bottom rounded up, so the panel's bottom is never above the viewport's (no gap above the keyboard).
 * @param {{ offsetTop: number, height: number } | null | undefined} vv
 * @param {number} innerWidth
 * @returns {{ top: number, height: number } | null} null on a wide screen or without a visual viewport
 */
export function viewportBox(vv, innerWidth) {
    if (!vv || innerWidth >= 760) return null;
    const top = Math.floor(vv.offsetTop);
    return { top, height: Math.ceil(vv.offsetTop + vv.height) - top };
}

/**
 * True while the on-screen keyboard is up: the visual viewport is clearly shorter than the window (issue #1000).
 * @param {{ height: number } | null | undefined} vv
 * @param {number} innerHeight
 * @returns {boolean}
 */
export const keyboardOpen = (vv, innerHeight) =>
    Boolean(vv) && Boolean(innerHeight) && innerHeight - (vv?.height ?? 0) > 120;

/**
 * Size the panel to the visible area (iOS keyboard, toolbar): top and height together, cleared again when it is closed or the screen is wide.
 * @param {{ hidden: boolean | string, style: { top: string, height: string } }} panel
 * @param {{ offsetTop: number, height: number } | null | undefined} vv
 * @param {number} innerWidth
 * @param {{ style: { setProperty: (name: string, value: string) => void, removeProperty: (name: string) => unknown } }} root
 * @param {number} [innerHeight] the window height; with the keyboard up the bottom safe-area padding is dropped to a small 8px gap (issue #1000)
 * @returns {{ top: number, height: number } | null}
 */
export function fitToViewport(panel, vv, innerWidth, root, innerHeight = 0) {
    const box = panel.hidden ? null : viewportBox(vv, innerWidth);
    if (!box) {
        root.style.removeProperty("--vvh");
        root.style.removeProperty("--chatpad");
        panel.style.top = "";
        panel.style.height = "";
        return null;
    }
    root.style.setProperty("--vvh", `${box.height}px`);
    if (keyboardOpen(vv, innerHeight)) root.style.setProperty("--chatpad", "8px");
    else root.style.removeProperty("--chatpad");
    panel.style.top = `${box.top}px`;
    panel.style.height = `${box.height}px`;
    return box;
}

/**
 * Keep a panel exactly on the visible area for as long as the page lives.
 * @param {HTMLElement} panel
 * @returns {() => void} call it when the panel opens or closes
 */
export function bindViewport(panel) {
    const run = () => {
        fitToViewport(
            panel,
            window.visualViewport,
            window.innerWidth,
            document.documentElement,
            window.innerHeight,
        );
    };
    window.visualViewport?.addEventListener("resize", run);
    window.visualViewport?.addEventListener("scroll", run);
    window.addEventListener("orientationchange", run);
    return run;
}

/**
 * The draft kept per conversation: stores the box text under the one you leave and returns the text of the one you open.
 * @param {Record<string, string>} store
 * @param {string | null} from
 * @param {string | null} to
 * @param {string} text
 * @returns {string}
 */
export function swapDraft(store, from, to, text) {
    if (from) store[from] = text;
    return (to && store[to]) || "";
}

/**
 * Rebuild a log without taking the scroll position from the reader: near the bottom (or on the first draw) it follows, scrolled up it stays put.
 * @param {Scroller} log
 * @param {() => void} rebuild
 * @param {{ first?: boolean, jump?: JumpLike | null, arrived?: boolean }} [opts] arrived = new content came in even if the log did not grow
 * @returns {boolean} whether it followed the bottom
 */
export function redrawLog(log, rebuild, { first = false, jump = null, arrived = false } = {}) {
    const near = isNear(log);
    const top = log.scrollTop;
    const before = log.scrollHeight;
    rebuild();
    const follow = shouldFollow({ near, first });
    log.scrollTop = follow ? log.scrollHeight : top;
    if (jump) {
        if (!follow && (arrived || log.scrollHeight > before)) jump.arrived();
        else jump.update();
    }
    return follow;
}

/**
 * One send at a time, in order (the Local chat runs one `claude` child; a manager takes a message per 2 s). run(item) resolves when that send is done; a waiting item can be removed.
 * @param {{ run: (item: QueueItem) => Promise<unknown>, gapMs?: number, now?: () => number, wait?: (ms: number) => Promise<void>, onChange?: () => void }} options
 * @returns {{ add: (text: string, extra?: { name?: string }) => QueueItem, remove: (id: number) => boolean, items: () => QueueItem[], waiting: () => QueueItem[] }}
 */
export function makeSendQueue({
    run,
    gapMs = 0,
    now = Date.now,
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    onChange = () => {},
}) {
    /** @type {QueueItem[]} */
    const items = [];
    let running = false;
    let lastEnd = -Infinity;
    let seq = 0;
    async function pump() {
        if (running) return;
        running = true;
        try {
            for (;;) {
                const item = items.find((x) => x.state === "waiting");
                if (!item) break;
                const gap = gapMs - (now() - lastEnd);
                if (gap > 0) await wait(gap);
                if (!items.includes(item)) continue; // removed while it waited
                item.state = "running";
                onChange();
                try {
                    await run(item);
                } catch {
                    // run reports its own failures; the queue goes on with the next message
                }
                lastEnd = now();
                items.splice(items.indexOf(item), 1);
                onChange();
            }
        } finally {
            running = false;
        }
    }
    return {
        add(text, extra = {}) {
            /** @type {QueueItem} */
            const item = { id: ++seq, text, state: "waiting", ...extra };
            items.push(item);
            onChange();
            void pump();
            return item;
        },
        remove(id) {
            const i = items.findIndex((x) => x.id === id && x.state === "waiting");
            if (i < 0) return false;
            items.splice(i, 1);
            onChange();
            return true;
        },
        items: () => items.slice(),
        waiting: () => items.filter((x) => x.state === "waiting"),
    };
}

/**
 * A message text without what the manager session adds or changes: `<pasted_content ...>` wrapper tags and all whitespace differences.
 * @param {string} text
 * @returns {string}
 */
function normalizeMessage(text) {
    return String(text ?? "")
        .replace(/<\/?pasted_content[^>]*>/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
}

/**
 * Whether a transcript turn is the message that was sent (issue #1067): equal after normalising, or (for a message of 12+ characters) containing it.
 * @param {string} sent
 * @param {string} turnText
 * @returns {boolean}
 */
export function sameMessage(sent, turnText) {
    const a = normalizeMessage(sent);
    const b = normalizeMessage(turnText);
    if (!a || !b) return false;
    return a === b || (a.length >= 12 && b.includes(a));
}

/**
 * A message that was sent to a manager and is not in its transcript yet: shown until a "me" turn with the same text appears (more of them than at send time), until a manager that was
 * started by it has finished a turn, or for 10 minutes ("not delivered yet").
 * @param {PendingMessage} item
 * @param {ManagerRead} read
 * @param {number} nowMs
 * @returns {"show" | "late" | "drop"}
 */
export function pendingStep(item, read, nowMs) {
    const have = (read?.turns || []).filter(
        (t) => t.role === "me" && sameMessage(item.text, t.text),
    ).length;
    if (have > (item.base || 0)) return "drop";
    if (item.viaInbox && read?.state === "waiting" && nowMs - item.at > VIA_INBOX_MS) return "drop";
    return nowMs - item.at > PENDING_MS ? "late" : "show";
}

/**
 * @param {string} tag
 * @param {Record<string, string | boolean | ((e: Event) => void) | undefined>} [props]
 * @param {...(Node | string | null)} kids
 * @returns {HTMLElement}
 */
function el(tag, props = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (value === undefined || value === false) continue;
        if (typeof value === "function") node.addEventListener(key.slice(2), value);
        else node.setAttribute(key, value === true ? "" : value);
    }
    for (const kid of kids) if (kid !== null) node.append(kid);
    return node;
}

/**
 * A message you sent that has not started or arrived yet: the normal "me" bubble with a small line under it (and an x while it can still be removed).
 * @param {{ text: string, label?: string, onRemove?: (() => void) | null }} options
 * @returns {HTMLElement}
 */
export function queuedNode({ text, label = "Queued", onRemove = null }) {
    const remove = onRemove
        ? el(
              "button",
              {
                  type: "button",
                  class: "compact secondary chatq-x",
                  "aria-label": "Remove from the queue",
                  onclick: onRemove,
              },
              "×",
          )
        : null;
    return el(
        "div",
        { class: "chatqueued" },
        el("div", { class: "chatmsg me queued" }, text),
        el("div", { class: "chatqmeta row-meta" }, label, remove),
    );
}

/**
 * The scroll-to-bottom button over the log (bottom right): hidden at the bottom, "New" when something arrived while you were up. Put its node next to the log inside a .chatlogwrap.
 * @param {HTMLElement} log
 * @returns {{ node: HTMLElement, update: () => void, arrived: () => void }}
 */
export function jumpButton(log) {
    const node = el(
        "button",
        {
            type: "button",
            class: "compact secondary chatjump",
            hidden: true,
            "aria-label": "Jump to the latest",
        },
        "↓",
    );
    let fresh = false;
    const update = () => {
        const s = jumpState({ distance: distanceFromBottom(log), arrived: fresh });
        if (!s.visible) fresh = false;
        node.hidden = !s.visible;
        node.dataset.fresh = String(s.fresh);
        node.textContent = s.fresh ? "↓ New" : "↓";
        node.setAttribute(
            "aria-label",
            s.fresh ? "Jump to the latest, there is something new" : "Jump to the latest",
        );
    };
    node.addEventListener("click", () => {
        log.scrollTop = log.scrollHeight;
        fresh = false;
        update();
    });
    log.addEventListener("scroll", update, { passive: true });
    return {
        node,
        update,
        arrived: () => {
            if (!isNear(log)) fresh = true;
            update();
        },
    };
}

/**
 * The log and its jump button in one wrapper (the button sits over the log's bottom right).
 * @param {HTMLElement} log
 * @param {{ node: HTMLElement }} jump
 * @returns {HTMLElement}
 */
export const logWrap = (log, jump) => el("div", { class: "chatlogwrap" }, log, jump.node);

/**
 * The text box with the small round Send button inside it (bottom right): Return is a new line, Cmd/Ctrl+Return sends, it grows to 5 lines and then scrolls inside itself.
 * @param {{ input: HTMLTextAreaElement, onSubmit: () => void, label?: string }} options
 * @returns {{ form: HTMLFormElement, send: HTMLButtonElement, grow: () => void }}
 */
export function composer({ input, onSubmit, label = "Send" }) {
    const send = /** @type {HTMLButtonElement} */ (
        el(
            "button",
            {
                type: "submit",
                class: "primary compact chatsend",
                "aria-label": label,
                title: label,
            },
            "↑",
        )
    );
    // Issue #1004: the outline and background live on the wrapper so only the TEXT fades at its top and bottom edge; the Send button sits outside the textarea's mask.
    input.classList.add("scrollfade", "compact");
    const updateFade = bindScrollFade(input);
    const box = el("div", { class: "chatbox" }, input, send);
    const form = /** @type {HTMLFormElement} */ (el("form", { class: "chatform" }, box));
    const grow = () => {
        input.style.height = "auto";
        if (!input.scrollHeight) return; // a hidden panel has nothing to measure yet
        const cs = getComputedStyle(input);
        const padding = [
            "paddingTop",
            "paddingBottom",
            "borderTopWidth",
            "borderBottomWidth",
        ].reduce(
            (sum, k) => sum + (parseFloat(/** @type {any} */ (cs)[k]) || 0), // any: indexing CSSStyleDeclaration by a name in this list
            0,
        );
        input.style.height = `${growHeight(input.scrollHeight, parseFloat(cs.lineHeight) || 22, padding)}px`;
        updateFade();
    };
    input.addEventListener("input", grow);
    input.addEventListener("keydown", (e) => {
        if (
            e.key === "Enter" &&
            !e.shiftKey &&
            !e.altKey &&
            !e.metaKey &&
            !e.ctrlKey &&
            !e.isComposing
        ) {
            const edit = continueList(input.value, input.selectionStart, input.selectionEnd);
            if (edit) {
                e.preventDefault();
                applyListEdit(input, edit);
                return;
            }
        }
        if (!sendKey(e)) return;
        e.preventDefault();
        form.requestSubmit();
    });
    form.addEventListener("submit", (e) => {
        e.preventDefault();
        onSubmit();
    });
    return { form, send, grow };
}

/**
 * The "..." menu of a panel header (a closed <details>): a small button that opens a dropdown of the controls; a tap outside closes it.
 * @param {...HTMLElement} items
 * @returns {HTMLDetailsElement}
 */
export function menuButton(...items) {
    const menu = /** @type {HTMLDetailsElement} */ (
        el(
            "details",
            { class: "chatmenu" },
            el("summary", { "aria-label": "More", title: "More" }, "⋯"),
            el("div", { class: "chatmenu-body" }, ...items),
        )
    );
    document.addEventListener("click", (e) => {
        if (menu.open && !menu.contains(/** @type {Node} */ (e.target))) menu.open = false;
    });
    return menu;
}
