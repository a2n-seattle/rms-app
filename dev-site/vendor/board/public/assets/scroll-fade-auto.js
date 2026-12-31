import { bindScrollFade } from "./chat-ui.js";

// Issue #1005: the scroll fade on every dialog and every multi-choice filter menu (.msel .menu). Bound when it opens, unbound when it closes. Events only, no timer.

/** @type {WeakMap<HTMLElement, { stop: () => void }>} */
const bound = new WeakMap();

/**
 * Fade a scroller's edges while it is open.
 * @param {HTMLElement} node
 */
export function fadeWhileOpen(node) {
    if (bound.has(node)) return;
    node.classList.add("scrollfade");
    bound.set(node, bindScrollFade(node));
}

/**
 * Stop fading a scroller (it closed).
 * @param {HTMLElement} node
 */
export function stopFade(node) {
    bound.get(node)?.stop();
    bound.delete(node);
    node.classList.remove("scrollfade");
}

/** Watch dialogs (showModal / show) and .msel menus (toggle). Safe to call twice. */
export function autoScrollFade() {
    if (typeof HTMLDialogElement === "undefined" || autoScrollFade.done) return;
    autoScrollFade.done = true;
    for (const name of /** @type {const} */ (["showModal", "show"])) {
        const real = HTMLDialogElement.prototype[name];
        HTMLDialogElement.prototype[name] = function () {
            real.call(this);
            fadeWhileOpen(this);
            this.addEventListener("close", () => stopFade(this), { once: true });
        };
    }
    document.addEventListener(
        "toggle",
        (e) => {
            const box = /** @type {HTMLDetailsElement} */ (e.target);
            if (!box?.matches?.("details.msel")) return;
            const menu = /** @type {HTMLElement | null} */ (box.querySelector(".menu"));
            if (!menu) return;
            if (box.open) fadeWhileOpen(menu);
            else stopFade(menu);
        },
        true,
    );
}
autoScrollFade.done = false;
autoScrollFade();
