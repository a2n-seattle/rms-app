// The Log in banner of the Dev board's Managers panel (issue #959). When a manager's Claude login has ended its session sits at a logged-out prompt; this banner shows that, and walks the same
// steps as the Settings "Claude login" card: open the sign-in link, approve, paste the code, Finish. The worker types `/login` into the manager's tmux session and the code back (worker/manager-login.js).
// The code lives only in the input box until Finish: it is never kept in the page's storage, a draft or a note, and the box is emptied the moment it is sent.

/**
 * @typedef {{ h: (tag: string, attrs?: Record<string, unknown> | null, ...kids: unknown[]) => HTMLElement }} Kit
 * @typedef {{ loggedOut?: boolean } | null | undefined} ManagerRead
 * @typedef {{ ok: boolean, status: number, body: Record<string, any> }} Answer
 */

/**
 * The panel's pieces, built once: `node` goes into the panel, `update` is called after every read of the selected manager.
 * @param {{ h: Kit["h"], fetchFn?: typeof fetch, confirm?: (title: string, text: string, ok: string, fn: () => void) => void, onChange?: (name: string) => void }} deps
 * @returns {{ node: HTMLElement, update: (name: string | null, read: ManagerRead) => void }}
 */
export function createLoginBanner({
    h,
    fetchFn = (url, init) => fetch(url, init),
    confirm = (_title, _text, _ok, fn) => fn(),
    onChange = () => {},
}) {
    /** @type {Record<string, { url: string } | null>} manager -> the sign-in step waiting for its code */
    const steps = {};
    /** @type {Record<string, boolean>} manager -> a sign-in finished, yet the session still shows the logged-out prompt */
    const stale = {};
    /** @type {Record<string, string>} */
    const messages = {};
    /** @type {string | null} */
    let current = null;
    /** @type {ManagerRead} */
    let read = null;
    let busy = false;
    /** @type {string} */
    let drawn = "";
    const node = h("div", {
        class: "mgr-login",
        role: "group",
        "aria-label": "Manager sign-in",
        hidden: true,
    });

    /**
     * @param {string} path
     * @param {Record<string, unknown>} [body]
     * @returns {Promise<Answer>}
     */
    async function post(path, body = {}) {
        try {
            const resp = await fetchFn(path, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(body),
            });
            if (resp.status === 401) location.href = "/login.html?next=/dev";
            const json = await resp.json().catch(() => ({}));
            return {
                ok: resp.ok,
                status: resp.status,
                body: json && typeof json === "object" ? json : {},
            };
        } catch {
            return { ok: false, status: 0, body: { message: "Could not reach the app." } };
        }
    }
    /** @param {string} name @param {string} tail @returns {string} */
    const path = (name, tail) => `/api/dev/manager/${encodeURIComponent(name)}/${tail}`;

    /** @param {string} name @param {string} text */
    function say(name, text) {
        messages[name] = text;
        if (name === current) draw();
    }

    /** @param {string} name */
    async function start(name) {
        busy = true;
        say(name, "Starting the sign-in...");
        const r = await post(path(name, "login"));
        busy = false;
        if (r.ok && r.body.state === "waiting-code" && typeof r.body.url === "string") {
            steps[name] = { url: r.body.url };
            say(name, "");
        } else say(name, String(r.body.message || `Could not start the sign-in (${r.status}).`));
    }

    /** @param {string} name @param {HTMLInputElement} box */
    async function finish(name, box) {
        const code = box.value.trim();
        if (!code) return say(name, "Paste the code first.");
        box.value = ""; // gone from the page the moment it is sent
        busy = true;
        say(name, "Signing in...");
        const r = await post(path(name, "login/code"), { code });
        busy = false;
        if (r.ok && r.body.state === "done") {
            steps[name] = null;
            stale[name] = r.body.loggedOut === true;
            say(
                name,
                stale[name]
                    ? "Signed in, but this session still shows the logged-out prompt."
                    : "Signed in.",
            );
            onChange(name);
        } else {
            if (r.status !== 400) steps[name] = null; // a code that was refused ends that sign-in: start again
            say(name, String(r.body.message || `Could not finish the sign-in (${r.status}).`));
        }
    }

    /** @param {string} name */
    function restart(name) {
        confirm(
            `Restart the ${name} manager?`,
            "This stops its session and starts a new one, which signs in with the saved login. Work in its worktrees is not lost.",
            "Restart",
            async () => {
                busy = true;
                say(name, "Restarting...");
                const off = await post("/api/system/mac/dev-manager", { action: "off", name });
                const on = off.ok
                    ? await post("/api/system/mac/dev-manager", { action: "on", name })
                    : off;
                busy = false;
                say(name, on.ok ? "Restarted." : String(on.body.message || "Could not restart."));
                onChange(name);
            },
        );
    }

    function draw() {
        const name = current;
        if (!name) drawn = "";
        const step = name ? steps[name] : null;
        const out = Boolean(name && read?.loggedOut);
        const note = name ? messages[name] || "" : "";
        node.hidden = !name || (!out && !step && !note);
        if (node.hidden || !name) return;
        // a poll redraws every 5 s: rebuild only when something shown changed, so a code being typed is never wiped
        const key = JSON.stringify([
            name,
            step?.url ?? null,
            out,
            Boolean(stale[name]),
            note,
            busy,
        ]);
        if (key === drawn) return;
        drawn = key;
        const kids = [];
        if (step) {
            const box = /** @type {HTMLInputElement} */ (
                h("input", {
                    type: "text",
                    id: "mgr-login-code",
                    autocomplete: "off",
                    autocapitalize: "off",
                    spellcheck: "false",
                    "aria-label": "Sign-in code",
                })
            );
            const done = h("button", { type: "button", id: "mgr-login-finish" }, "Finish");
            const cancel = h(
                "button",
                { type: "button", class: "secondary", id: "mgr-login-cancel" },
                "Cancel",
            );
            done.addEventListener("click", () => finish(name, box));
            cancel.addEventListener("click", () => {
                steps[name] = null;
                say(name, "");
            });
            kids.push(
                h(
                    "p",
                    { class: "hint" },
                    "1. ",
                    h(
                        "a",
                        {
                            href: step.url,
                            target: "_blank",
                            rel: "noopener noreferrer",
                            id: "mgr-login-link",
                        },
                        "Open the Claude sign-in",
                    ),
                    " and approve. 2. Paste the code it shows:",
                ),
                h("div", { class: "controls" }, box, done, cancel),
            );
        } else if (out) {
            const go = h("button", { type: "button", id: "mgr-login-start" }, "Log in");
            go.addEventListener("click", () => start(name));
            const row = [go];
            if (stale[name]) {
                const again = h(
                    "button",
                    { type: "button", class: "secondary", id: "mgr-login-restart" },
                    "Restart session",
                );
                again.addEventListener("click", () => restart(name));
                row.push(again);
            }
            kids.push(
                h(
                    "p",
                    { class: "hint" },
                    `${name} is logged out: its Claude login ended, so it cannot work.`,
                ),
                h("div", { class: "controls" }, ...row),
            );
        }
        if (note) kids.push(h("p", { class: "row-meta mgr-login-note", role: "status" }, note));
        node.replaceChildren(...kids);
        if (busy) for (const b of node.querySelectorAll("button")) b.disabled = true;
    }

    return {
        node,
        update(name, next) {
            current = name;
            read = next;
            if (name && !next?.loggedOut) delete stale[name];
            draw();
        },
    };
}
