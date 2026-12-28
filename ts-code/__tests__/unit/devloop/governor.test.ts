import {
    HOUR,
    WEEK,
    POLICY,
    allowedWeekPct,
    canStart,
    liveGrants,
    paceDecision,
    slotsView,
    tickVerdict,
    toMs,
    Decision,
    Pace,
    Slots,
} from "../../../__dev__/devloop/governor"

// Wed 2026-12-23 12:00 Pacific = 20:00Z. The week resets Tue 2026-12-29 19:00 Pacific (03:00Z on the 30th).
const RESET = Date.parse("2026-12-30T03:00:00Z")
const NOW = Date.parse("2026-12-28T20:00:00Z") // Mon 12:00 Pacific, 6 days before... within the week ending RESET

const usage = (five: number, week: number, at = NOW) => ({
    at,
    five_hour: { used_percentage: five, resets_at: (NOW + 3 * HOUR) / 1000 },
    seven_day: { used_percentage: week, resets_at: RESET / 1000 },
})
const okPace: Pace = { ok: true, code: "ok", detail: "within pace" }
const slots = (over: Partial<Slots> = {}): Slots => ({ total: 1, mine: [], others: [], ignored: [], free: 1, macFree: 3, ...over })

describe("toMs", () => {
    it("reads seconds and milliseconds", () => {
        expect(toMs(1798456800)).toBe(1798456800000)
        expect(toMs(1798456800000)).toBe(1798456800000)
    })
})

describe("allowedWeekPct", () => {
    it("is 0 before the first working hour of the week", () => {
        expect(allowedWeekPct(RESET - WEEK + HOUR, RESET)).toBe(0)
    })
    it("adds 3% per working hour (Mon-Fri 08:00-13:00 Pacific)", () => {
        // Mon 2026-12-28 12:00 Pacific: Wed 23, Thu 24, Fri 25 (6 steps each) are complete, Mon 28 has 08..12 = 5 steps -> but the week
        // started Tue 12-22 19:00 Pacific: Wed, Thu, Fri = 3 days x 6 x 3 = 54, Mon 08..12 = 5 x 3 = 15.
        expect(allowedWeekPct(NOW, RESET)).toBe(69)
    })
    it("does not rise on a weekend", () => {
        const satMorning = Date.parse("2026-12-26T18:00:00Z") // Sat 10:00 Pacific
        const satNight = Date.parse("2026-12-27T07:00:00Z") // Sat 23:00 Pacific
        expect(allowedWeekPct(satNight, RESET)).toBe(allowedWeekPct(satMorning, RESET))
        expect(allowedWeekPct(satNight, RESET)).toBe(54)
    })
    it("is capped at the weekly maximum", () => {
        expect(allowedWeekPct(RESET - 1, RESET, { ...POLICY, hourStep: 50 })).toBe(100)
    })
})

describe("paceDecision", () => {
    it("allows within pace", () => {
        expect(paceDecision(usage(20, 46), NOW)).toMatchObject({ ok: true, code: "ok" })
    })
    it("waits when the 5-hour session is at the ceiling", () => {
        const p = paceDecision(usage(90, 10), NOW)
        expect(p).toMatchObject({ ok: false, code: "usage-pace" })
        expect(p.detail).toContain("90%")
        expect(paceDecision(usage(89, 10), NOW).ok).toBe(true)
    })
    it("waits when the week is at or above the allowed total", () => {
        expect(paceDecision(usage(10, 69), NOW)).toMatchObject({ ok: false, code: "usage-pace" })
        expect(paceDecision(usage(10, 68), NOW).ok).toBe(true)
    })
    it("fails open on a missing, non-object or stale usage file", () => {
        expect(paceDecision(null, NOW)).toMatchObject({ ok: true, code: "no-usage" })
        expect(paceDecision("junk" as never, NOW)).toMatchObject({ ok: true, code: "no-usage" })
        expect(paceDecision({} as never, NOW)).toMatchObject({ ok: true, code: "no-usage" })
        expect(paceDecision(usage(99, 99, NOW - POLICY.usageMaxAgeMs - 1), NOW)).toMatchObject({ ok: true, code: "no-usage" })
    })
})

describe("liveGrants", () => {
    it("keeps young entries and ignores stale or malformed ones", () => {
        const r = liveGrants(
            {
                "the-col#1": { manager: "the-col", at: NOW - HOUR },
                "jyau-life#2": { manager: "jyau-life", at: new Date(NOW - 2 * HOUR).toISOString() },
                "old#3": { at: NOW - POLICY.grantMaxAgeMs - 1 },
                "bad#4": { at: "yesterday-ish" },
                "none#5": {},
                "null#6": null,
            },
            NOW,
        )
        expect(r.live).toEqual(["the-col#1", "jyau-life#2"])
        expect(r.ignored).toEqual(["old#3", "bad#4", "none#5", "null#6"])
    })
    it("treats a missing, array or scalar file as empty", () => {
        for (const g of [null, undefined, [], "x", 5] as unknown[]) expect(liveGrants(g, NOW)).toEqual({ live: [], ignored: [] })
    })
})

describe("slotsView", () => {
    it("runs alone with no state and no grants", () => {
        expect(slotsView(null, null, NOW)).toEqual({ total: 1, mine: [], others: [], ignored: [], free: 1, macFree: 3 })
    })
    it("drops stale own holders and counts others' live grants against the Mac budget", () => {
        const s = slotsView(
            { holders: { "428": { at: NOW - 1000 }, "429": { at: NOW - POLICY.slotMaxAgeMs - 1 } } },
            { "the-col#9": { at: NOW }, "rms-app#428": { at: NOW }, "x#1": { at: 1 } },
            NOW,
            { total: 2, macBudget: 3 },
        )
        expect(s.mine).toEqual(["428"])
        expect(s.others).toEqual(["the-col#9"])
        expect(s.ignored).toEqual(["x#1"])
        expect(s.free).toBe(1)
        expect(s.macFree).toBe(1)
    })
    it("never goes negative and survives a bad state file", () => {
        const s = slotsView({ holders: "junk" } as never, { "a#1": { at: NOW }, "b#2": { at: NOW } }, NOW, { macBudget: 1 })
        expect(s.macFree).toBe(0)
        expect(s.mine).toEqual([])
    })
})

describe("canStart", () => {
    it("starts when nothing blocks", () => {
        expect(canStart(428, { paused: false, pace: okPace, slots: slots() })).toMatchObject({ decision: "start", reason: "ok" })
    })
    it("pause always wins", () => {
        expect(canStart(428, { paused: true, pace: okPace, slots: slots() })).toMatchObject({ decision: "wait", reason: "pause" })
    })
    it("waits on pace, own slots, the Mac budget and a repeat start", () => {
        const pace: Pace = { ok: false, code: "usage-pace", detail: "week at 99%" }
        expect(canStart(1, { paused: false, pace, slots: slots() })).toMatchObject({ reason: "usage-pace", detail: "week at 99%" })
        expect(canStart(1, { paused: false, pace: okPace, slots: slots({ free: 0, mine: ["7"] }) })).toMatchObject({ reason: "no-slot", detail: "1/1 slots in use" })
        expect(canStart(1, { paused: false, pace: okPace, slots: slots({ macFree: 0, others: ["the-col#9"] }) })).toMatchObject({ reason: "mac-budget" })
        expect(canStart(7, { paused: false, pace: okPace, slots: slots({ free: 0, mine: ["7"] }) })).toMatchObject({ reason: "already-running" })
    })
})

describe("tickVerdict", () => {
    const start: Decision = { decision: "start", reason: "ok", detail: "" }
    const wait = (reason: Decision["reason"]): Decision => ({ decision: "wait", reason, detail: "why" })
    it("says PAUSED, with or without issues", () => {
        expect(tickVerdict({ paused: true, issues: [1], decide: () => start })).toEqual({ line: "PAUSED", code: 1 })
        expect(tickVerdict({ paused: false, issues: [1], decide: () => wait("pause") })).toEqual({ line: "PAUSED", code: 1 })
    })
    it("says IDLE when nothing is approved", () => {
        expect(tickVerdict({ paused: false, issues: [], decide: () => start })).toEqual({ line: "IDLE", code: 1 })
    })
    it("says WORK for the first issue it may start", () => {
        const seen: number[] = []
        const v = tickVerdict({ paused: false, issues: [428, 429], decide: (n) => (seen.push(n), start) })
        expect(v).toEqual({ line: "WORK: build 428", code: 0 })
        expect(seen).toEqual([428])
    })
    it("says WAITING for slot reasons and DENIED for pace", () => {
        expect(tickVerdict({ paused: false, issues: [428], decide: () => wait("no-slot") })).toEqual({ line: "WAITING no-slot: why (next build #428)", code: 1 })
        expect(tickVerdict({ paused: false, issues: [428], decide: () => wait("mac-budget") }).line).toMatch(/^WAITING mac-budget/)
        expect(tickVerdict({ paused: false, issues: [428], decide: () => wait("usage-pace") })).toEqual({ line: "DENIED usage-pace: why (next build #428)", code: 1 })
    })
    it("prints WORK when the issue list could not be read", () => {
        expect(tickVerdict({ paused: false, issues: null, decide: () => start })).toEqual({ line: "WORK: could not read the approved issues, look yourself", code: 0 })
    })
})
