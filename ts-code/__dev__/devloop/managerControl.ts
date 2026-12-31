/**
 * Manager chat and login (issue GH-472), adapted from jyau-life's worker/manager-chat.js and worker/manager-login.js. The manager is ONE Claude
 * Code session in the tmux session `manager-rms-app`. Everything with a side effect is injected (tmux, files, clock) so the tests use fakes.
 *   read       the tail of the transcript as at most 60 scrubbed turns (tool outputs never sent)
 *   send       one bracketed paste into the tmux session (load-buffer + paste-buffer -p), then Enter; at most 2000 characters, one per 2 s
 *   interrupt  one Escape
 *   login      types /login ONLY into a pane that shows the logged-out prompt; returns the claude.com / claude.ai link
 *   login-code types the pasted code; held in memory for that one call, never stored, written, logged or returned
 */
import { cleanCode, findUrl, isLoggedOut, loginStage } from "./paneLogin"
import { MAX_TURNS, parseTranscript, Turn } from "./transcript"

export const MAX_TEXT = 2000
export const MSG_GAP_MS = 2000
export const SESSION = "manager-rms-app"
export const PASTE_BUFFER = "rms-dev-chat"
export const URL_WAIT_MS = 30_000
export const CODE_WAIT_MS = 45_000
export const POLL_MS = 500
const PANE_ARGS = ["capture-pane", "-p", "-J", "-S", "-60"]

export interface Reply {
    status: number
    body: Record<string, unknown>
}
const bad = (status: number, message: string): Reply => ({ status, body: { ok: false, message } })

/** One call per `gap` ms per key; the caller keeps the clock. */
export function makeRateGate(gapMs: number, now: () => number) {
    const last = new Map<string, number>()
    return {
        /** true = allowed (and recorded), false = too soon. */
        take(key: string): boolean {
            const t = now()
            const prev = last.get(key)
            if (prev !== undefined && t - prev < gapMs) return false
            last.set(key, t)
            return true
        },
    }
}

export interface ControlDeps {
    tmux: (args: string[]) => Promise<string>
    session?: string
    /** The manager's recorded Claude session id, or null. */
    sessionId: () => string | null
    /** The tail of that session's transcript (JSONL), or null when there is none. */
    transcriptTail: (id: string) => string | null
    /** Writes a file in the manager inbox (the durable copy) and returns its path, or null. */
    writeInbox: (text: string) => string | null
    removeFile: (path: string) => void
    /** Writes the text to a private temp file for `tmux load-buffer`; returns its path. */
    writeTemp: (text: string) => string
    now?: () => number
    sleep?: (ms: number) => Promise<void>
    log?: (line: string) => void
    urlWaitMs?: number
    codeWaitMs?: number
    pollMs?: number
}

export function createManagerControl(deps: ControlDeps) {
    const session = deps.session || SESSION
    const now = deps.now || Date.now
    const sleep = deps.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
    const log = deps.log || (() => undefined)
    const urlWaitMs = deps.urlWaitMs ?? URL_WAIT_MS
    const codeWaitMs = deps.codeWaitMs ?? CODE_WAIT_MS
    const pollMs = deps.pollMs ?? POLL_MS
    const gate = makeRateGate(MSG_GAP_MS, now)
    let busy = false

    const up = async (): Promise<boolean> => {
        try {
            await deps.tmux(["has-session", "-t", session])
            return true
        } catch {
            return false
        }
    }
    const pane = async (): Promise<string> => {
        try {
            return await deps.tmux([...PANE_ARGS, "-t", session])
        } catch {
            return ""
        }
    }
    const typeText = (text: string) => deps.tmux(["send-keys", "-t", session, "-l", "--", text])
    const enter = () => deps.tmux(["send-keys", "-t", session, "Enter"])

    async function waitPane(limitMs: number, done: (text: string) => boolean, onStage?: (stage: string) => Promise<void>): Promise<string> {
        let text = await pane()
        for (let waited = 0; !done(text) && waited < limitMs; waited += pollMs) {
            if (onStage) await onStage(loginStage(text))
            await sleep(pollMs)
            text = await pane()
        }
        return text
    }

    async function read(): Promise<Reply> {
        const id = deps.sessionId()
        const running = await up()
        let turns: Turn[] = []
        if (id) {
            const tail = deps.transcriptTail(id)
            if (tail) turns = parseTranscript(tail, MAX_TURNS)
        }
        const loggedOut = running ? isLoggedOut(await pane()) : false
        return { status: 200, body: { ok: true, up: running, loggedOut, turns } }
    }

    async function send(raw: unknown): Promise<Reply> {
        const text = typeof raw === "string" ? raw.trim() : ""
        if (!text) return bad(400, "Nothing to send.")
        if (text.length > MAX_TEXT) return bad(400, `The message is longer than ${MAX_TEXT} characters.`)
        if (!(await up())) return bad(409, "The manager is not running.")
        if (!gate.take("send")) return bad(429, "One message every 2 seconds.")
        const inbox = deps.writeInbox(text)
        const tmp = deps.writeTemp(text)
        try {
            await deps.tmux(["load-buffer", "-b", PASTE_BUFFER, tmp])
            await deps.tmux(["paste-buffer", "-p", "-d", "-b", PASTE_BUFFER, "-t", session])
            await enter()
        } catch {
            log("manager chat: send failed")
            return bad(502, "The message could not be sent to the manager.")
        } finally {
            deps.removeFile(tmp)
            if (inbox) deps.removeFile(inbox) // the paste IS the delivery; an undelivered copy goes too, the error tells Jeremy
        }
        log(`manager chat: message, ${text.length} characters`) // the length only, never the text
        return { status: 200, body: { ok: true, message: "Sent." } }
    }

    async function interrupt(): Promise<Reply> {
        if (!(await up())) return bad(409, "The manager is not running.")
        try {
            await deps.tmux(["send-keys", "-t", session, "Escape"])
        } catch {
            return bad(502, "The manager could not be interrupted.")
        }
        return { status: 200, body: { ok: true, message: "Interrupted." } }
    }

    async function login(): Promise<Reply> {
        if (!(await up())) return bad(409, "The manager is not running.")
        if (busy) return bad(409, "A sign-in step is already running.")
        if (!gate.take("login")) return bad(429, "One sign-in step every 2 seconds.")
        busy = true
        try {
            let text = await pane()
            const stage = loginStage(text)
            if (stage !== "code") {
                if (stage !== "logged-out" && stage !== "menu") return bad(409, "The manager is not logged out.")
                if (stage === "logged-out") {
                    await typeText("/login")
                    await enter()
                }
                let chose = false
                text = await waitPane(
                    urlWaitMs,
                    (t) => loginStage(t) === "code",
                    async (s) => {
                        if (s === "menu" && !chose) {
                            chose = true
                            await enter() // the first method (the Claude account) is the default
                        }
                    }
                )
            }
            const url = loginStage(text) === "code" ? findUrl(text) : null
            if (!url) return bad(502, "Could not read the sign-in link from the manager's screen.")
            log("manager login: link ready")
            return { status: 200, body: { ok: true, state: "waiting-code", url } }
        } catch {
            return bad(502, "The sign-in could not be started.")
        } finally {
            busy = false
        }
    }

    async function loginCode(raw: unknown): Promise<Reply> {
        const code = cleanCode(raw)
        if (!code) return bad(400, "That does not look like the code from the sign-in page.")
        if (!(await up())) return bad(409, "The manager is not running.")
        if (busy) return bad(409, "A sign-in step is already running.")
        if (!gate.take("login-code")) return bad(429, "One try every 2 seconds.")
        busy = true
        try {
            if (loginStage(await pane()) !== "code") return bad(409, "No sign-in is waiting for a code. Press Log in first.")
            await typeText(code)
            await enter()
            const text = await waitPane(codeWaitMs, (t) => ["done", "failed", "none"].includes(loginStage(t)))
            const stage = loginStage(text)
            if (stage === "failed") return bad(400, "The code was not accepted. Start the sign-in again.")
            if (stage !== "done" && stage !== "none") return bad(502, "The sign-in did not finish. Try again.")
            if (stage === "done") await enter() // "Press Enter to continue"
            log("manager login: signed in") // never the code
            return { status: 200, body: { ok: true, state: "done", loggedOut: isLoggedOut(await pane()) } }
        } catch {
            return bad(502, "The code could not be sent to the manager.")
        } finally {
            busy = false
        }
    }

    /** POST /control/manager-chat {op: read|send|interrupt|login|login-code}. */
    async function handle(body: any): Promise<Reply> {
        const b = body && typeof body === "object" ? body : {}
        switch (b.op) {
            case "read":
                return read()
            case "send":
                return send(b.text)
            case "interrupt":
                return interrupt()
            case "login":
                return login()
            case "login-code":
                return loginCode(b.code)
            default:
                return bad(400, "op must be read, send, interrupt, login or login-code.")
        }
    }
    return { handle, read, send, interrupt, login, loginCode }
}
