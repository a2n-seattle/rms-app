import { createManagerControl, makeRateGate, MAX_TEXT, PASTE_BUFFER, SESSION } from "../../../__dev__/devloop/managerControl"

const LINK = "https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz"
const CODE = "SECRETCODE123abc"

/** A fake tmux: records every call; `panes` is the queue of capture-pane answers (the last one repeats). */
function fake(opts: { up?: boolean; panes?: string[]; failOn?: string } = {}) {
    const calls: string[][] = []
    const panes = [...(opts.panes ?? [""])]
    const tmux = async (args: string[]) => {
        calls.push(args)
        if (args[0] === "has-session" && opts.up === false) throw new Error("no session")
        if (opts.failOn && args[0] === opts.failOn) throw new Error("boom")
        if (args[0] === "capture-pane") return panes.length > 1 ? (panes.shift() as string) : panes[0]
        return ""
    }
    return { tmux, calls }
}

function setup(o: Parameters<typeof fake>[0] = {}, extra: Record<string, unknown> = {}) {
    const f = fake(o)
    let t = 10_000
    const logs: string[] = []
    const files = new Map<string, string>()
    const removed: string[] = []
    const control = createManagerControl({
        tmux: f.tmux,
        sessionId: () => "11111111-2222-3333-4444-555555555555",
        transcriptTail: () => JSON.stringify({ type: "user", message: { content: "hello" } }),
        writeInbox: (text) => (files.set("/inbox/1.json", text), "/inbox/1.json"),
        writeTemp: (text) => (files.set("/tmp/x.txt", text), "/tmp/x.txt"),
        removeFile: (p) => removed.push(p),
        now: () => t,
        sleep: async (ms) => { t += ms },
        log: (l) => logs.push(l),
        urlWaitMs: 2000,
        codeWaitMs: 2000,
        pollMs: 500,
        ...extra,
    })
    return { ...f, control, logs, files, removed, advance: (ms: number) => { t += ms } }
}

describe("rate gate", () => {
    it("lets one call per gap through per key", () => {
        let t = 0
        const g = makeRateGate(2000, () => t)
        expect(g.take("a")).toBe(true)
        t = 1999
        expect(g.take("a")).toBe(false)
        expect(g.take("b")).toBe(true)
        t = 2000
        expect(g.take("a")).toBe(true)
    })
})

describe("read", () => {
    it("returns the parsed turns, up and loggedOut", async () => {
        const s = setup({ panes: ["> hi"] })
        const r = await s.control.handle({ op: "read" })
        expect(r.status).toBe(200)
        expect(r.body).toEqual({ ok: true, up: true, loggedOut: false, turns: [{ role: "me", text: "hello", actions: [] }] })
    })
    it("reports a down session and a logged-out pane", async () => {
        expect((await setup({ up: false }).control.handle({ op: "read" })).body).toMatchObject({ up: false, loggedOut: false })
        expect((await setup({ panes: ["Not logged in · Please run /login"] }).control.handle({ op: "read" })).body).toMatchObject({ up: true, loggedOut: true })
    })
})

describe("send", () => {
    it("pastes the text as ONE bracketed paste then Enter, with the buffer file removed", async () => {
        const s = setup()
        const r = await s.control.handle({ op: "send", text: "  hello manager  " })
        expect(r).toEqual({ status: 200, body: { ok: true, message: "Sent." } })
        expect(s.calls.slice(1)).toEqual([
            ["load-buffer", "-b", PASTE_BUFFER, "/tmp/x.txt"],
            ["paste-buffer", "-p", "-d", "-b", PASTE_BUFFER, "-t", SESSION],
            ["send-keys", "-t", SESSION, "Enter"],
        ])
        expect(s.files.get("/tmp/x.txt")).toBe("hello manager")
        expect(s.removed).toEqual(expect.arrayContaining(["/tmp/x.txt", "/inbox/1.json"]))
        expect(s.logs.join("\n")).not.toContain("hello manager")
    })
    it("refuses empty, over 2000 characters and a down session (409)", async () => {
        const s = setup()
        expect((await s.control.handle({ op: "send", text: "   " })).status).toBe(400)
        expect((await s.control.handle({ op: "send", text: "x".repeat(MAX_TEXT + 1) })).status).toBe(400)
        expect((await s.control.handle({ op: "send", text: "x".repeat(MAX_TEXT) })).status).toBe(200)
        expect((await setup({ up: false }).control.handle({ op: "send", text: "hi" })).status).toBe(409)
    })
    it("allows one message per 2 seconds", async () => {
        const s = setup()
        expect((await s.control.handle({ op: "send", text: "a" })).status).toBe(200)
        expect((await s.control.handle({ op: "send", text: "b" })).status).toBe(429)
        s.advance(2000)
        expect((await s.control.handle({ op: "send", text: "c" })).status).toBe(200)
    })
    it("reports a failed paste as 502 and removes the inbox copy", async () => {
        const s = setup({ failOn: "paste-buffer" })
        expect((await s.control.handle({ op: "send", text: "hi" })).status).toBe(502)
        expect(s.removed).toContain("/inbox/1.json")
    })
})

describe("interrupt", () => {
    it("sends one Escape, 409 when down", async () => {
        const s = setup()
        expect((await s.control.handle({ op: "interrupt" })).status).toBe(200)
        expect(s.calls.filter((c) => c[0] === "send-keys")).toEqual([["send-keys", "-t", SESSION, "Escape"]])
        expect((await setup({ up: false }).control.handle({ op: "interrupt" })).status).toBe(409)
    })
})

describe("login", () => {
    it("types /login into a logged-out pane, takes the default method, and returns only the link", async () => {
        const s = setup({ panes: ["Not logged in · Please run /login", "Select login method:\n 1. Claude account with subscription", `Open this link\n${LINK}\nPaste code here if prompted >`] })
        const r = await s.control.handle({ op: "login" })
        expect(r).toEqual({ status: 200, body: { ok: true, state: "waiting-code", url: LINK } })
        const keys = s.calls.filter((c) => c[0] === "send-keys").map((c) => c.slice(3))
        expect(keys[0]).toEqual(["-l", "--", "/login"])
        expect(keys[1]).toEqual(["Enter"])
        expect(keys[2]).toEqual(["Enter"]) // the menu: the first method
    })
    it("refuses a pane that does not show the logged-out prompt (409) and types nothing", async () => {
        const s = setup({ panes: ["> working on issue 472"] })
        expect((await s.control.handle({ op: "login" })).status).toBe(409)
        expect(s.calls.filter((c) => c[0] === "send-keys")).toEqual([])
    })
    it("409 when the manager is down; 502 when no link shows up in time", async () => {
        expect((await setup({ up: false }).control.handle({ op: "login" })).status).toBe(409)
        expect((await setup({ panes: ["Not logged in"] }).control.handle({ op: "login" })).status).toBe(502)
    })
    it("returns the link again when the code prompt is already showing, without typing /login", async () => {
        const s = setup({ panes: [`${LINK}\nPaste code here >`] })
        expect((await s.control.handle({ op: "login" })).body).toMatchObject({ url: LINK })
        expect(s.calls.filter((c) => c[0] === "send-keys")).toEqual([])
    })
})

describe("login-code", () => {
    const waiting = `${LINK}\nPaste code here if prompted >`
    it("types the code, presses Enter on success, and never stores, logs or returns the code", async () => {
        const s = setup({ panes: [waiting, "Login successful. Press Enter to continue", "> hello"] })
        const r = await s.control.handle({ op: "login-code", code: ` ${CODE} ` })
        expect(r).toEqual({ status: 200, body: { ok: true, state: "done", loggedOut: false } })
        expect(s.calls.filter((c) => c[0] === "send-keys").map((c) => c.slice(3))).toEqual([["-l", "--", CODE], ["Enter"], ["Enter"]])
        expect(JSON.stringify(r)).not.toContain(CODE)
        expect(s.logs.join("\n")).not.toContain(CODE)
        expect([...s.files.values()].join("\n")).not.toContain(CODE)
    })
    it("400 for a code that is not one word, with no tmux call at all", async () => {
        const s = setup({ panes: [waiting] })
        expect((await s.control.handle({ op: "login-code", code: "two words" })).status).toBe(400)
        expect((await s.control.handle({ op: "login-code" })).status).toBe(400)
        expect(s.calls).toEqual([])
    })
    it("409 when no sign-in waits for a code, and the code is not typed", async () => {
        const s = setup({ panes: ["> hello"] })
        const r = await s.control.handle({ op: "login-code", code: CODE })
        expect(r.status).toBe(409)
        expect(JSON.stringify(r)).not.toContain(CODE)
        expect(s.calls.filter((c) => c[0] === "send-keys")).toEqual([])
    })
    it("400 when the page says the code failed, without echoing it", async () => {
        const s = setup({ panes: [waiting, "OAuth error: Invalid code"] })
        const r = await s.control.handle({ op: "login-code", code: CODE })
        expect(r.status).toBe(400)
        expect(JSON.stringify(r)).not.toContain(CODE)
    })
    it("one try per 2 seconds", async () => {
        const s = setup({ panes: [waiting, "OAuth error: Invalid code"] })
        expect((await s.control.handle({ op: "login-code", code: CODE })).status).toBe(400)
        expect((await s.control.handle({ op: "login-code", code: CODE })).status).toBe(429)
    })
})

describe("handle", () => {
    it("400 for an unknown op or a body that is not an object", async () => {
        const s = setup()
        expect((await s.control.handle({ op: "rm" })).status).toBe(400)
        expect((await s.control.handle(null)).status).toBe(400)
        expect((await s.control.handle("send")).status).toBe(400)
    })
})
