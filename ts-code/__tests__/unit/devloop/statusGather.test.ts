import { assemble, checksGreen, gatherStatus, mergeClassOf, stageOf } from "../../../__dev__/devloop/statusGather"

const lab = (...n: string[]) => n.map((name) => ({ name }))
const issue = (number: number, labels: string[], extra = {}) => ({ number, title: `issue ${number}`, url: `https://github.com/a2n-seattle/rms-app/issues/${number}`, labels: lab(...labels), createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z", ...extra })

const fakeGh = (answers: Record<string, unknown>) => (args: string[]) => {
    const key = `${args[0]} ${args[1]} ${args[3]}`
    if (!(key in answers)) throw new Error(`unexpected gh call: ${key}`)
    const a = answers[key]
    if (a instanceof Error) throw a
    return a
}

const pr = (number: number, body: string, extra = {}) => ({ number, title: `pr ${number}`, url: `https://github.com/a2n-seattle/rms-app/pull/${number}`, body, createdAt: "2026-12-03T00:00:00Z", isDraft: false, mergeable: "MERGEABLE", statusCheckRollup: [{ conclusion: "SUCCESS" }], ...extra })

describe("stageOf", () => {
    it("walks the stages by label, PR, merge and held slot", () => {
        expect(stageOf([])).toBe("filed")
        expect(stageOf(["bug"])).toBe("triaged")
        expect(stageOf(["idea", "priority-low"])).toBe("triaged")
        expect(stageOf(["plan-proposed", "idea"])).toBe("plan")
        expect(stageOf(["approved", "plan-proposed"])).toBe("approved")
        expect(stageOf(["approved"], { slot: true })).toBe("building")
        expect(stageOf(["approved"], { pr: true })).toBe("pr")
        expect(stageOf(["approved"], { merged: true, pr: true })).toBe("verifying")
    })
})

describe("mergeClassOf and checksGreen", () => {
    it("reads the first word of the merge class section", () => {
        expect(mergeClassOf("## Merge class\nsignificant: adds express")).toBe("significant")
        expect(mergeClassOf("## Merge class\nRoutine")).toBe("routine")
        expect(mergeClassOf("nothing")).toBeNull()
    })
    it("is green only when there are checks and all passed or were skipped", () => {
        expect(checksGreen([{ conclusion: "SUCCESS" }, { conclusion: "SKIPPED" }])).toBe(true)
        expect(checksGreen([{ conclusion: "SUCCESS" }, { conclusion: "FAILURE" }])).toBe(false)
        expect(checksGreen([{ state: "PENDING" }])).toBe(false)
        expect(checksGreen([])).toBe(false)
        expect(checksGreen(undefined)).toBe(false)
    })
})

describe("gatherStatus with a fake gh", () => {
    const answers = {
        "issue list open": [
            issue(10, ["bug", "priority-high"]),
            issue(11, ["idea", "approved", "needs-human"]),
            issue(12, ["idea", "approved"]),
            issue(13, ["idea", "needs-manual-test"]),
            issue(14, ["epic", "plan-proposed", "<bad>"]),
        ],
        "pr list open": [pr(20, "## Merge class\nroutine, docs only\nRefs #12"), pr(21, "no ref here", { mergeable: "CONFLICTING", statusCheckRollup: [{ conclusion: "FAILURE" }] })],
        "pr list merged": [pr(30, "Refs #11", { mergedAt: "2026-12-05T00:00:00Z" }), pr(31, "Refs #99", { mergedAt: "2026-12-04T00:00:00Z" })],
        "issue list closed": [{ number: 40, title: "done one", url: "https://github.com/a2n-seattle/rms-app/issues/40", closedAt: "2026-12-06T00:00:00Z", labels: [] as string[] }],
    }
    const governor = { paused: false, verdict: { allow: true, code: "ok", reason: "pace ok" }, slots: { total: 3, mine: ["10"], free: 2 } }
    const rec = gatherStatus({ gh: fakeGh(answers), governor, now: 99 })!

    it("derives each issue's stage, flags and priority", () => {
        const by = (n: number) => rec.issues.find((i: any) => i.number === n)
        expect(by(10)).toMatchObject({ stage: "building", priority: "high", flags: [] })
        expect(by(11)).toMatchObject({ stage: "verifying", flags: ["needs-human"], merged: { number: 30, latest: true } })
        expect(by(12)).toMatchObject({ stage: "pr", pr: { number: 20, mergeClass: "routine", verified: true, mergeable: true } })
        expect(by(14)).toMatchObject({ stage: "plan", flags: ["epic"] })
        expect(by(13).flags).toEqual(["needs-manual-test"])
    })

    it("fills the lists and the governor numbers, and leaves the rest empty", () => {
        expect(rec).toMatchObject({ at: 99, repo: "rms-app", paused: false, runs: [], unsafe: false, killSwitch: false })
        expect(rec.current).toEqual([{ number: 10, title: "issue 10", state: "building", url: null }])
        expect(rec.queue.map((q: any) => q.number)).toEqual([])
        expect(rec.prs.map((p: any) => p.number)).toEqual([20, 21])
        expect(rec.manualTests).toEqual([expect.objectContaining({ number: 13 })])
        expect(rec.done).toEqual([expect.objectContaining({ number: 40, title: "done one", shippedAt: Date.parse("2026-12-06T00:00:00Z") })])
        expect(rec.slots).toMatchObject({ slots: 3, running: 1, free: 2, verdict: "ok" })
        expect(rec.verdict).toMatchObject({ allow: true, code: "ok", reason: "pace ok" })
    })

    it("lists an approved issue with no PR and no slot in the queue, and reports a pause", () => {
        const r = gatherStatus({ gh: fakeGh({ ...answers, "issue list open": [issue(50, ["approved"])], "pr list open": [] }), governor: { paused: true, verdict: { allow: false, code: "paused" }, slots: null }, now: 1 })!
        expect(r.queue.map((q: any) => q.number)).toEqual([50])
        expect(r).toMatchObject({ paused: true, slots: null, verdict: { allow: false, code: "paused" } })
        expect(r.pauseReason).toContain("paused")
    })

    it("returns null, never throws, when gh fails or answers with junk", () => {
        expect(gatherStatus({ gh: fakeGh({ ...answers, "pr list open": new Error("rate limited") }) })).toBeNull()
        expect(gatherStatus({ gh: () => { throw new Error("no gh") } })).toBeNull()
        const junk = gatherStatus({ gh: () => "not a list" })!
        expect(junk.issues).toEqual([])
    })
})

describe("assemble", () => {
    it("never marks an issue verified from an empty check list", () => {
        const r = assemble({ issues: [issue(1, [])], prs: [pr(2, "Refs #1", { statusCheckRollup: [] })], merged: [], closed: [] }, {}, 1)!
        expect(r.issues[0].pr.verified).toBe(false)
    })
})
