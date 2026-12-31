import {
    checkedWord, lastResult, LIFE_WORKER_LABEL, mayAutoMerge, shouldWake, spoolAction, spoolFiles, standDownReason, WAKE_MIN_GAP_MS,
} from "../../../__dev__/devloop/workerLoop"
import { decideSwitch, resultLine, scheduleMessage, decideMessage } from "../../../__dev__/devloop/worker"

describe("standDownReason", () => {
    const alive = (pid: number) => pid === 4242
    it("stands down when the jyau-life launchd label is loaded", () => {
        expect(standDownReason({ launchdLoaded: true, ownerPid: null, pidAlive: alive })).toContain(LIFE_WORKER_LABEL)
    })
    it("stands down when the spool owner is a running pid", () => {
        expect(standDownReason({ launchdLoaded: false, ownerPid: 4242, pidAlive: alive })).toContain("4242")
    })
    it("runs when the owner marker is stale or absent and nothing is loaded", () => {
        expect(standDownReason({ launchdLoaded: false, ownerPid: 1, pidAlive: alive })).toBeNull()
        expect(standDownReason({ launchdLoaded: false, ownerPid: null, pidAlive: alive })).toBeNull()
    })
})

describe("contract steps", () => {
    it("reads the last RESULT line of a run", () => {
        const out = `blah\n${resultLine("announced", 5)}\nmore\n${resultLine("merged", 472)}\n`
        expect(lastResult(out)).toEqual({ step: "merged", issue: 472 })
        expect(lastResult(resultLine("dry", null))).toEqual({ step: "dry", issue: null })
        expect(lastResult("no result here\nRESULT {bad")).toBeNull()
    })
    it("turns the spool messages the scripts write into actions", () => {
        const now = 1_000_000
        expect(spoolAction(scheduleMessage(477, now - 300_000), now)).toEqual({ kind: "auto-merge", pr: 477, due: true })
        expect(spoolAction(scheduleMessage(477, now), now)).toEqual({ kind: "auto-merge", pr: 477, due: false })
        expect(spoolAction(decideMessage("merged #477"), now)).toEqual({ kind: "post-merge", pr: 477 })
        expect(spoolAction(decideMessage("something else"), now).kind).toBe("bad")
        expect(spoolAction({ op: "schedule.add", kind: "auto-merge", repo: "other", pr: 1, at: 1 }, now).kind).toBe("bad")
        expect(spoolAction(null, now).kind).toBe("bad")
    })
    it("maps post-merge-check exit codes to the --checked word", () => {
        expect([0, 1, 3, 2, null].map(checkedWord)).toEqual(["pass", "fail", "norun", "norun", "norun"])
    })
    it("lists only real spool files, oldest first", () => {
        expect(spoolFiles(["20-1-ab.json", ".20-1-ab.json.tmp", "10-1-cd.json", "5-1-ee.json.bad", "notes.txt"])).toEqual(["10-1-cd.json", "20-1-ab.json"])
    })
})

describe("auto-merge switch", () => {
    it("never runs while the stem's .off exists, runs otherwise", () => {
        expect(mayAutoMerge(decideSwitch({ devstate: null, ask: () => "error", fileExists: (n) => n === "auto-merge-rms-app.off" }))).toBe(false)
        expect(mayAutoMerge(decideSwitch({ devstate: null, ask: () => "error", fileExists: () => false }))).toBe(true)
        expect(mayAutoMerge(decideSwitch({ devstate: "/x", ask: () => "error", fileExists: () => false }))).toBe(false)
    })
})

describe("shouldWake", () => {
    it("wakes only on a WORK tick, not again for the same line inside the gap", () => {
        expect(shouldWake({ code: 1, line: "IDLE" }, null, 0)).toBe(false)
        expect(shouldWake({ code: 0, line: "WORK: build 5" }, null, 0)).toBe(true)
        expect(shouldWake({ code: 0, line: "WORK: build 5" }, { line: "WORK: build 5", at: 0 }, WAKE_MIN_GAP_MS - 1)).toBe(false)
        expect(shouldWake({ code: 0, line: "WORK: build 5" }, { line: "WORK: build 5", at: 0 }, WAKE_MIN_GAP_MS)).toBe(true)
        expect(shouldWake({ code: 0, line: "WORK: build 6" }, { line: "WORK: build 5", at: 0 }, 1)).toBe(true)
    })
})
