import {
    DEFAULT_WAIT_S,
    STEMS,
    SwitchAnswer,
    SwitchIo,
    SpoolIo,
    answerOf,
    decideMessage,
    decideSwitch,
    parseChecked,
    parseWaitS,
    prArg,
    resultLine,
    resultStep,
    scheduleMessage,
    spoolFor,
    writeSpool,
} from "../../../__dev__/devloop/worker"

describe("resultStep", () => {
    it("maps every auto-merge action to a worker step", () => {
        expect(resultStep("veto window opened")).toBe("announced")
        expect(resultStep("wait", ["veto window still open"])).toBe("waiting")
        expect(resultStep("wait", ["comment hold"])).toBe("held")
        expect(resultStep("wait", ["check build is FAILURE"])).toBe("wait")
        expect(resultStep("wait")).toBe("wait")
        expect(resultStep("dry: would open the veto window")).toBe("dry")
        expect(resultStep("dry: would merge")).toBe("dry")
        expect(resultStep("merged")).toBe("merged")
        expect(resultStep("closed")).toBe("closed")
    })
    it("prints one parseable RESULT line", () => {
        expect(resultLine("merged", 460)).toBe('RESULT {"step":"merged","issue":460}')
        expect(resultLine("dry", null)).toBe('RESULT {"step":"dry","issue":null}')
    })
})

describe("spool messages", () => {
    it("schedules the next run 5 minutes after the announce time with the exact fields", () => {
        expect(scheduleMessage(461, 1_000_000)).toEqual({ op: "schedule.add", kind: "auto-merge", at: 1_300_000, from: 1_000_000, repo: "rms-app", pr: 461 })
        expect(decideMessage("merged #461")).toEqual({ op: "decide", why: "merged #461" })
    })
    it("chooses a message per step", () => {
        expect(spoolFor("announced", 5, 10)).toEqual(scheduleMessage(5, 10))
        expect(spoolFor("waiting", 5, 10)).toEqual(scheduleMessage(5, 10))
        expect(spoolFor("waiting", 5, null)).toBeNull()
        expect(spoolFor("merged", 5, null)).toEqual({ op: "decide", why: "merged #5" })
        for (const s of ["held", "wait", "dry", "closed"] as const) expect(spoolFor(s, 5, 10)).toBeNull()
    })
    it("writes atomically, and only when the spool folder exists", () => {
        const calls: string[] = []
        const io = (exists: boolean): SpoolIo => ({
            exists: () => exists,
            write: (p, d) => calls.push(`write ${p} ${d.trim()}`),
            rename: (a, b) => calls.push(`rename ${a} ${b}`),
        })
        expect(writeSpool("/s", decideMessage("x"), { now: 7, pid: 9, hex: "ab12cd", io: io(false) })).toBe("off")
        expect(calls).toEqual([])
        expect(writeSpool("/s", decideMessage("x"), { now: 7, pid: 9, hex: "ab12cd", io: io(true) })).toBe("spooled")
        expect(calls).toEqual(['write /s/.7-9-ab12cd.json.tmp {"op":"decide","why":"x"}', "rename /s/.7-9-ab12cd.json.tmp /s/7-9-ab12cd.json"])
    })
    it("reports error instead of throwing", () => {
        const io: SpoolIo = {
            exists: () => true,
            write: () => {
                throw new Error("disk")
            },
            rename: () => undefined,
        }
        expect(writeSpool("/s", decideMessage("x"), { io })).toBe("error")
    })
})

describe("decideSwitch", () => {
    const withDev = (off: SwitchAnswer, on: SwitchAnswer) => ({
        devstate: "/d.mjs",
        ask: (_d: string, name: string) => (name === STEMS.off ? off : on),
        fileExists: (): boolean => {
            throw new Error("files must not be read when devstate answers")
        },
    })
    const files = (have: string[]): SwitchIo => ({ devstate: null, ask: () => "error" as SwitchAnswer, fileExists: (n: string) => have.includes(n) })
    it("asks devstate: off stops, on is live, no on is a dry run", () => {
        expect(decideSwitch(withDev("on", "on"))).toMatchObject({ stopped: true })
        expect(decideSwitch(withDev("off", "on"))).toEqual({ stopped: false, dry: false, why: "live" })
        expect(decideSwitch(withDev("off", "off"))).toMatchObject({ stopped: false, dry: true })
    })
    it("fails closed when devstate is installed but does not answer", () => {
        expect(decideSwitch(withDev("error", "on"))).toMatchObject({ stopped: true })
        expect(decideSwitch(withDev("off", "error"))).toMatchObject({ stopped: true })
    })
    it("falls back to the stem's files when devstate is not installed", () => {
        expect(decideSwitch(files([]))).toMatchObject({ stopped: false, dry: true })
        expect(decideSwitch(files([STEMS.on]))).toMatchObject({ stopped: false, dry: false })
        expect(decideSwitch(files([STEMS.on, STEMS.off]))).toMatchObject({ stopped: true })
    })
    it("does not read the global kill switch", () => {
        expect(decideSwitch(files(["auto-merge.off", STEMS.on]))).toMatchObject({ stopped: false, dry: false })
    })
    it("maps devstate exit codes", () => {
        expect([0, 1, 70, 2, null].map(answerOf)).toEqual(["on", "off", "error", "error", "error"])
    })
})

describe("argument parsing", () => {
    it("parses --checked without reading its PR as the PR to merge", () => {
        expect(parseChecked(["--checked", "12", "pass"])).toEqual({ pr: 12, word: "pass" })
        expect(parseChecked(["--checked", "12", "norun"])).toEqual({ pr: 12, word: "norun" })
        expect(parseChecked(["12", "--dry"])).toBeNull()
        expect(parseChecked(["--checked", "12", "maybe"])).toEqual({ error: "usage: --checked <pr> pass|fail|norun" })
        expect(parseChecked(["--checked"])).toHaveProperty("error")
    })
    it("finds the PR number and skips the --wait-s value", () => {
        expect(prArg(["--dry", "461"])).toBe(461)
        expect(prArg(["461", "--wait-s", "1200"])).toBe(461)
        expect(prArg(["--wait-s", "1200", "461"])).toBe(461)
        expect(prArg([])).toBe(0)
    })
    it("caps the post-merge wait at 1140 s by default", () => {
        expect(DEFAULT_WAIT_S).toBe(1140)
        expect(parseWaitS(["5"])).toBe(1140)
        expect(parseWaitS(["5", "--wait-s", "1200"])).toBe(1200)
        expect(parseWaitS(["5", "--wait-s", "x"])).toBe(1140)
    })
})
