import { BOARD_FLAGS, BOARD_STAGES, MAX_ISSUES, ghUrl, normalizeStatus } from "../../../__dev__/devloop/statusRecord"

describe("normalizeStatus", () => {
    it("rejects anything that is not an object", () => {
        for (const v of [null, undefined, 5, "x", [], [{}]]) expect(normalizeStatus(v)).toBeNull()
    })

    it("fills every jyau-life field with an empty value from {}", () => {
        const r = normalizeStatus({}, 1234)!
        expect(r).toMatchObject({
            at: 1234, repo: "rms-app", mode: "full", override: null, machinePaused: false, machineSince: null, repoPause: null,
            unsafe: false, killSwitch: false, paused: false, pauseReason: null, current: [], prs: [], queue: [], runs: [],
            issues: [], slots: null, verdict: null, manualTests: [], done: [],
        })
    })

    it("falls back to `filed` for an unknown stage and keeps every known one", () => {
        const stage = (s: unknown) => normalizeStatus({ issues: [{ number: 5, stage: s }] })!.issues[0].stage
        expect(stage("bogus")).toBe("filed")
        expect(stage(undefined)).toBe("filed")
        for (const s of BOARD_STAGES) expect(stage(s)).toBe(s)
    })

    it("keeps only known flags and at most eight", () => {
        const r = normalizeStatus({ issues: [{ number: 5, flags: [...BOARD_FLAGS, ...BOARD_FLAGS] }] })!
        expect(r.issues[0].flags).toHaveLength(8)
        expect(r.issues[0].flags.every((f: string) => (BOARD_FLAGS as readonly string[]).includes(f))).toBe(true)
        expect(normalizeStatus({ issues: [{ number: 5, flags: ["nope", "epic"] }] })!.issues[0].flags).toEqual(["epic"])
    })

    it("caps oversize strings", () => {
        const r = normalizeStatus({
            pauseReason: "p".repeat(500),
            issues: [{ number: 5, title: "t".repeat(500), text: "x".repeat(9000), pr: { number: 7, body: "b".repeat(9000) } }],
            done: [{ number: 1, title: "d".repeat(500) }],
        })!
        expect(r.pauseReason).toHaveLength(200)
        expect(r.issues[0].title).toHaveLength(120)
        expect(r.issues[0].text).toHaveLength(3000)
        expect(r.issues[0].pr.body).toHaveLength(3000)
        expect(r.done[0].title).toHaveLength(120)
    })

    it("keeps github.com links and drops every other link", () => {
        expect(ghUrl("https://github.com/a2n-seattle/rms-app/pull/1")).toBe("https://github.com/a2n-seattle/rms-app/pull/1")
        for (const u of ["http://github.com/x", "https://evil.com/https://github.com/", "https://github.com.evil.com/x", "javascript:alert(1)", 5, null]) expect(ghUrl(u)).toBeNull()
        const r = normalizeStatus({
            prs: [{ number: 1, url: "https://evil.com/x" }, { number: 2, url: "https://github.com/a/b/pull/2" }],
            issues: [{ number: 5, url: "http://github.com/x", pr: { number: 7, url: "https://evil.com" } }],
            done: [{ number: 3, url: "ftp://github.com/x" }],
        })!
        expect(r.prs.map((p: any) => p.url)).toEqual([null, "https://github.com/a/b/pull/2"])
        expect(r.issues[0].url).toBeNull()
        expect(r.issues[0].pr.url).toBeNull()
        expect(r.done[0].url).toBeNull()
    })

    it("treats missing or wrong-typed lists as empty and drops rows without a number", () => {
        const r = normalizeStatus({ issues: "nope", prs: 5, queue: null, current: {}, runs: "x", manualTests: undefined, done: [{ title: "no number" }] })!
        expect([r.issues, r.prs, r.queue, r.current, r.runs, r.manualTests, r.done]).toEqual([[], [], [], [], [], [], []])
        expect(normalizeStatus({ issues: [{ title: "no number" }, { number: -1 }, { number: 2e6 }, { number: 9 }] })!.issues.map((i: any) => i.number)).toEqual([9])
    })

    it("caps the lists", () => {
        const many = (n: number) => Array.from({ length: n }, (_, i) => ({ number: i + 1, title: "t" }))
        const r = normalizeStatus({ issues: many(300), prs: many(50), queue: many(50), current: many(50), runs: many(50), manualTests: many(50), done: many(50) })!
        expect(r.issues).toHaveLength(MAX_ISSUES)
        expect([r.prs.length, r.queue.length, r.current.length, r.runs.length, r.manualTests.length, r.done.length]).toEqual([20, 20, 5, 10, 20, 10])
    })

    it("keeps a valid merge class and verdict, drops invalid ones", () => {
        const r = normalizeStatus({
            issues: [{ number: 5, pr: { number: 7, mergeClass: "routine", verified: true, mergeable: true } }, { number: 6, pr: { number: 8, mergeClass: "huge" } }],
            verdict: { allow: false, code: "weird", reason: "r".repeat(400), resumeAt: "2026-12-31T00:00:00Z" },
        })!
        expect(r.issues[0].pr).toMatchObject({ mergeClass: "routine", verified: true, mergeable: true, draft: false })
        expect(r.issues[1].pr.mergeClass).toBeNull()
        expect(r.verdict).toEqual({ allow: false, code: "other", reason: "r".repeat(200), resumeAt: "2026-12-31T00:00:00.000Z" })
        expect(normalizeStatus({ verdict: { code: "ok" } })!.verdict).toBeNull()
    })

    it("sanitizes slots, the repo name and the ghLimit", () => {
        const r = normalizeStatus({
            repo: "RMS-App", slots: { slots: 2, running: 1, free: 1, tier: "best", holder: "a b", why: "w".repeat(300), config: { maxBuilders: 3, bad: "x" } },
            ghLimit: { graphql: { remaining: 10.7, limit: 100 }, rest: { remaining: "x" }, refused: { kind: "nope", resetAt: 5 } },
        })!
        expect(r.repo).toBe("rms-app")
        expect(r.slots).toMatchObject({ slots: 2, running: 1, free: 1, tier: "best", holder: null, config: { maxBuilders: 3 } })
        expect(r.slots.why).toHaveLength(160)
        expect(r.ghLimit).toEqual({ graphql: { remaining: 10, limit: 100, resetAt: null }, rest: null })
        expect(normalizeStatus({ repo: "../etc" })!.repo).toBe("rms-app")
    })

    it("is idempotent", () => {
        const once = normalizeStatus({ issues: [{ number: 5, title: "x", stage: "plan", flags: ["epic"], priority: "high", t: { filed: 5 } }], paused: true }, 7)!
        expect(normalizeStatus(once, 8)).toEqual(once)
    })
})
