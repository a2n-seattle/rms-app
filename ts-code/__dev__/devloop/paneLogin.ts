/**
 * Manager sign-in screen texts (issue GH-472), ported from jyau-life's shared/claude-pane-login.js. A manager is ONE interactive Claude Code
 * session in a tmux pane. These are the exact screen texts that say the manager is logged out and where its `/login` has got to.
 * They live in ONE list so that a Claude Code update that rewords a prompt fails paneLogin.test.ts instead of failing silently.
 */

export const PANE_LOGIN: Record<"loggedOut" | "menu" | "pasteCode" | "done" | "failed", RegExp[]> = {
    loggedOut: [/Not logged in/i, /Please run \/login/i, /OAuth token has expired/i, /Invalid API key/i],
    menu: [/Select login method/i, /Claude account with subscription/i],
    pasteCode: [/Paste code here/i],
    done: [/Login successful/i, /Logged in as/i],
    failed: [/OAuth error/i, /Invalid code/i, /Login failed/i],
}

const ESC = String.fromCharCode(27)
const ANSI = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]|${ESC}\\][^\\x07${ESC}]*(?:\\x07|${ESC}\\\\)|${ESC}[()][A-Z0-9]|\\r`, "g")
/** Terminal control sequences and carriage returns out of captured pane text. */
export const stripAnsi = (s: string): string => String(s).replace(ANSI, "")

const HOSTS = ["claude.com", "claude.ai", "console.anthropic.com"]
const URL_START = /https:\/\/(?:claude\.com|claude\.ai|console\.anthropic\.com)\/[^\s"'<>\\]*/
const URL_PART = /^[A-Za-z0-9%\-._~:/?#[\]@!$&'()*+,;=]+$/

/** The sign-in link: an https claude.com / claude.ai / console.anthropic.com address and nothing else (a wrapped link is joined). null when none. */
export function findUrl(text: string): string | null {
    const lines = stripAnsi(text).split("\n")
    for (let i = 0; i < lines.length; i++) {
        const m = URL_START.exec(lines[i])
        if (!m) continue
        let url = m[0]
        if (m.index + url.length === lines[i].trimEnd().length)
            for (let j = i + 1; j < lines.length && URL_PART.test(lines[j].trim()) && url.length < 4000; j++) url += lines[j].trim()
        try {
            const u = new URL(url)
            if (u.protocol === "https:" && HOSTS.includes(u.hostname)) return u.href
        } catch {
            /* not a link */
        }
    }
    return null
}

/** The code from the sign-in page: one word of letters, digits and a few signs, 1 to 400 characters; null otherwise. */
export function cleanCode(c: unknown): string | null {
    const s = String(c ?? "").trim()
    return s.length >= 1 && s.length <= 400 && /^[A-Za-z0-9_\-#.~%+/=]+$/.test(s) ? s : null
}

const anyOf = (list: RegExp[], text: string) => list.some((re) => re.test(text))
const lastLines = (pane: string, count: number) =>
    stripAnsi(pane)
        .split("\n")
        .map((l) => l.trimEnd())
        .filter(Boolean)
        .slice(-count)
        .join("\n")

/** True when the last lines of the pane show the logged-out prompt (an older mention in the conversation does not count). */
export const isLoggedOut = (pane: string): boolean => anyOf(PANE_LOGIN.loggedOut, lastLines(pane, 12))

export type LoginStage = "failed" | "done" | "code" | "menu" | "logged-out" | "none"
/** Where the interactive login has got to. code = the link is shown and the paste prompt waits; menu = choose a login method. */
export function loginStage(pane: string): LoginStage {
    const text = lastLines(pane, 40)
    if (anyOf(PANE_LOGIN.failed, text)) return "failed"
    if (anyOf(PANE_LOGIN.done, text)) return "done"
    if (anyOf(PANE_LOGIN.pasteCode, text) && findUrl(pane)) return "code"
    if (anyOf(PANE_LOGIN.menu, text)) return "menu"
    return isLoggedOut(pane) ? "logged-out" : "none"
}
