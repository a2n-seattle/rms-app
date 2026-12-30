import {
    OWN_BRANCH,
    bodyFacts,
    classify,
    decideMerge,
    isThrottleOnly,
    needsRebuild,
    parseSyncResult,
    postMergeAction,
    revertNames,
    revertScope,
    runState,
    MergeInput,
} from "../../../__dev__/devloop/rules"

const body = "## Summary\nx\n\n## Merge class\nroutine: docs only\n\n## Decisions Needed\nNone\n\nRefs #5\n"
const base = (): MergeInput => ({
    head: "GH-12/yauj/v1",
    draft: false,
    behind: false,
    checks: [{ name: "run-unit-test", state: "SUCCESS" }],
    files: ["README.md", "ts-code/__tests__/unit/devloop/rules.test.ts"],
    body,
    labels: [],
    issue: { number: 5, labels: ["approved"] },
    killSwitch: false,
})

describe("OWN_BRANCH", () => {
    it("matches only GH-<N>/yauj/v<k>", () => {
        expect(OWN_BRANCH.test("GH-42/yauj/v1")).toBe(true)
        expect(OWN_BRANCH.test("GH-42/yauj/v12")).toBe(true)
        expect(OWN_BRANCH.test("GH-42/someone/v1")).toBe(false)
        expect(OWN_BRANCH.test("GH-42/yauj/v1/x")).toBe(false)
        expect(OWN_BRANCH.test("issue-42")).toBe(false)
        expect(OWN_BRANCH.test("revert-42")).toBe(false)
    })
})

describe("classify", () => {
    it("docs, tests and dev tooling are routine", () => {
        expect(classify(["README.md", "ts-code/__tests__/unit/a.test.ts", ".claude/skills/x/SKILL.md", "scripts/dev/a.mjs"]).class).toBe("routine")
    })
    it.each([
        "amplify/backend.ts",
        "amplify.yml",
        "ts-code/src/db/ItemsTable.ts",
        ".github/workflows/backend-cd.yml",
        "backend-build.js",
        "package.json",
        "package-lock.json",
        "ts-code/src/handlers/api/auth/Login.ts",
        "web/src/iam/policy.ts",
    ])("%s is significant", (f) => {
        const r = classify(["README.md", f])
        expect(r.class).toBe("significant")
        expect(r.reasons[0]).toContain(f)
    })
    it("source outside the routine list is significant, and an empty PR is too", () => {
        expect(classify(["ts-code/src/api/AddItem.ts"]).class).toBe("significant")
        expect(classify([]).class).toBe("significant")
    })
})

describe("bodyFacts", () => {
    it("reads the builder's class and Decisions Needed", () => {
        expect(bodyFacts(body)).toEqual({ builder: "routine", decisionsNone: true })
        expect(bodyFacts("## Merge class\n**Significant** - infra\n## Decisions Needed\n- pick one\n")).toEqual({ builder: "significant", decisionsNone: false })
        expect(bodyFacts("nothing")).toEqual({ builder: null, decisionsNone: false })
    })
})

describe("decideMerge", () => {
    it("merges a green routine own PR for an approved issue", () => {
        expect(decideMerge(base())).toEqual({ action: "merge", why: [] })
    })
    it("never merges someone else's branch", () => {
        const r = decideMerge({ ...base(), head: "GH-12/other/v1" })
        expect(r.action).toBe("wait")
        expect(r.why[0]).toContain("not GH-<N>/yauj/v<k>")
    })
    it("waits on red, pending or missing checks", () => {
        expect(decideMerge({ ...base(), checks: [{ name: "x", state: "FAILURE" }] }).why).toContain("check x is FAILURE")
        expect(decideMerge({ ...base(), checks: [{ name: "x", state: "PENDING" }] }).action).toBe("wait")
        expect(decideMerge({ ...base(), checks: [] }).why).toContain("no checks reported yet")
    })
    it("waits for significant files, a significant builder class, decisions, hold, draft, behind and the kill switch", () => {
        expect(decideMerge({ ...base(), files: ["amplify/backend.ts"] }).action).toBe("wait")
        expect(decideMerge({ ...base(), body: body.replace("routine: docs", "significant: infra") }).why).toContain("builder class is significant, not routine")
        expect(decideMerge({ ...base(), body: body.replace("None", "- a question") }).why).toContain("`## Decisions Needed` is not None")
        expect(decideMerge({ ...base(), labels: ["hold"] }).why).toContain("label hold")
        expect(decideMerge({ ...base(), draft: true }).why).toContain("PR is a draft")
        expect(decideMerge({ ...base(), behind: true }).why).toContain("PR is behind alpha")
        expect(decideMerge({ ...base(), killSwitch: true }).action).toBe("wait")
    })
    it("needs an approved issue without a flag label", () => {
        expect(decideMerge({ ...base(), issue: null }).why).toContain("the PR names no issue (`Refs #N`)")
        expect(decideMerge({ ...base(), issue: { number: 5, labels: [] } }).why).toContain("issue #5 is not approved")
        expect(decideMerge({ ...base(), issue: { number: 5, labels: ["approved", "needs-human"] } }).why).toContain("issue #5 has label needs-human")
    })
})

describe("post-merge", () => {
    it("maps a workflow run to a state; a missing or cancelled run could not run", () => {
        expect(runState({ status: "completed", conclusion: "success" })).toBe("pass")
        expect(runState({ status: "completed", conclusion: "failure" })).toBe("fail")
        expect(runState({ status: "completed", conclusion: "timed_out" })).toBe("fail")
        expect(runState({ status: "completed", conclusion: "cancelled" })).toBe("could-not-run")
        expect(runState({ status: "in_progress", conclusion: null })).toBe("pending")
        expect(runState(null)).toBe("could-not-run")
    })
    it("a failed run reverts once; a failed re-check stops and tells; could-not-run never reverts", () => {
        expect(postMergeAction("pass", false)).toBe("close")
        expect(postMergeAction("fail", false)).toBe("revert")
        expect(postMergeAction("fail", true)).toBe("stop-and-tell")
        expect(postMergeAction("could-not-run", false)).toBe("tell-could-not-run")
        expect(postMergeAction("could-not-run", true)).toBe("tell-could-not-run")
        expect(postMergeAction("pending", false)).toBe("wait")
    })
    it("the revert may touch only the merged PR's files", () => {
        expect(revertScope(["a.ts", "b.ts"], ["a.ts"])).toEqual({ ok: true, extra: [] })
        expect(revertScope(["a.ts"], ["a.ts", "c.ts"])).toEqual({ ok: false, extra: ["c.ts"] })
        expect(revertScope(["a.ts"], []).ok).toBe(false)
    })
    it("a revert branch is not an own branch, so it is never auto-merged", () => {
        const n = revertNames(7)
        expect(n.branch).toBe("revert-7")
        expect(OWN_BRANCH.test(n.branch)).toBe(false)
    })
})

import { POST_MERGE_MARK, hasPostMergeMarker, onePrConflicts, postMergeComment } from "../../../__dev__/devloop/rules"

describe("postMergeComment / hasPostMergeMarker", () => {
    it("words a pass and a fail, each ending with the marker of that PR", () => {
        const pass = postMergeComment(431, "c0c6e9dc1d06", "pass") as string
        expect(pass).toContain("Post-merge check of #431 (c0c6e9d): deploy and `test:integ` passed.")
        expect(pass.endsWith(`${POST_MERGE_MARK} pr=431 state=pass -->`)).toBe(true)
        const fail = postMergeComment(432, "133d7ce9fa", "fail") as string
        expect(fail).toContain("deploy or `test:integ` FAILED")
        expect(fail.endsWith(`${POST_MERGE_MARK} pr=432 state=fail -->`)).toBe(true)
    })
    it("posts nothing when no verdict was reached", () => {
        expect(postMergeComment(431, "abc", "could-not-run")).toBeNull()
        expect(postMergeComment(431, "abc", "pending")).toBeNull()
    })
    it("is idempotent per merged PR: only the same PR's marker counts", () => {
        const c = postMergeComment(431, "abcdef0", "pass") as string
        expect(hasPostMergeMarker(["hello", c], 431)).toBe(true)
        expect(hasPostMergeMarker([c], 43)).toBe(false)
        expect(hasPostMergeMarker([c], 4310)).toBe(false)
        expect(hasPostMergeMarker([], 431)).toBe(false)
    })
})

describe("onePrConflicts (one PR per issue)", () => {
    const pr = (number: number, state: string, body: string, head = `GH-${number}/yauj/v1`) => ({ number, head, body, state })
    it("finds an open or merged PR that already refs the issue", () => {
        const prs = [pr(10, "OPEN", "x\n\nRefs #5"), pr(11, "MERGED", "Closes #5"), pr(12, "OPEN", "Refs #6")]
        expect(onePrConflicts(5, prs).map((p) => p.number)).toEqual([10, 11])
    })
    it("ignores the PR itself, closed PRs, revert PRs and other issues (#5 is not #50)", () => {
        const prs = [
            pr(10, "OPEN", "Refs #5"),
            pr(13, "CLOSED", "Refs #5"),
            pr(14, "MERGED", "Refs #5", "revert-10"),
            pr(15, "OPEN", "Refs #50"),
        ]
        expect(onePrConflicts(5, prs, 10)).toEqual([])
        expect(onePrConflicts(5, prs).map((p) => p.number)).toEqual([10])
    })
    it("matches the keyword case-insensitively and tolerates an empty body", () => {
        expect(onePrConflicts(7, [pr(20, "OPEN", "REFS #7"), pr(21, "OPEN", "")]).map((p) => p.number)).toEqual([20])
    })
})

describe("needsRebuild", () => {
    it("is true for ts-code and package files", () => {
        expect(needsRebuild(["docs/a.md", "ts-code/__dev__/devloop/rules.ts"])).toBe(true)
        expect(needsRebuild(["package-lock.json"])).toBe(true)
        expect(needsRebuild(["package.json"])).toBe(true)
    })
    it("is false for docs, skills, web and nothing", () => {
        expect(needsRebuild(["docs/a.md", ".claude/skills/dev-loop/SKILL.md", "web/package.json"])).toBe(false)
        expect(needsRebuild([])).toBe(false)
    })
})

describe("parseSyncResult", () => {
    it("reads pulled, up-to-date and skipped", () => {
        expect(parseSyncResult('{"action":"pulled","from":"a1","to":"b2"}')).toEqual({ status: "pulled", from: "a1", to: "b2" })
        expect(parseSyncResult('{"action":"up-to-date"}')).toEqual({ status: "up-to-date" })
        expect(parseSyncResult('{"action":"skipped","reason":"dirty"}')).toEqual({ status: "skipped", reason: "dirty" })
    })
    it("treats unparseable or unknown output as skipped", () => {
        expect(parseSyncResult("not json")).toEqual({ status: "skipped", reason: "unparseable output" })
        expect(parseSyncResult('{"action":"weird"}')).toEqual({ status: "skipped", reason: "unrecognized result" })
        expect(parseSyncResult("null")).toEqual({ status: "skipped", reason: "unrecognized result" })
    })
})

describe("isThrottleOnly", () => {
    const throttle = `  ● Amplify Tests › will run successfully when write apis are called

    Error: add-item returned 400: {"error":"The level of configured provisioned throughput for the table was exceeded."}

      at callApi (x.ts:1:1)
`
    const other = `  ● Amplify Tests › will list items

    expect(received).toEqual(expected)
`
    it("is true when the only failure is a provisioned throughput error", () => {
        expect(isThrottleOnly(`PASS\n${throttle}\nTests: 1 failed, 3 passed`)).toBe(true)
        expect(isThrottleOnly(`${throttle}\n${throttle}`)).toBe(true)
    })
    it("ignores console blocks that mention the retry", () => {
        const consoleBlock = "  ● Console\n\n    console.warn\n      add-item: provisioned throughput exceeded, retry 1/4 in 1000ms\n"
        expect(isThrottleOnly(`${consoleBlock}\n${throttle}`)).toBe(true)
        expect(isThrottleOnly(`${consoleBlock}\nTests: 3 passed`)).toBe(false)
    })
    it("is false with any other failure", () => {
        expect(isThrottleOnly(`${throttle}\n${other}`)).toBe(false)
        expect(isThrottleOnly(other)).toBe(false)
    })
    it("is false for a deploy failure, a suite that did not run, or an empty log", () => {
        expect(isThrottleOnly("Error: CloudFormation stack failed: provisioned throughput")).toBe(false)
        expect(isThrottleOnly("  ● Test suite failed to run\n\n provisioned throughput")).toBe(false)
        expect(isThrottleOnly("")).toBe(false)
        expect(isThrottleOnly("  \n")).toBe(false)
    })
})
