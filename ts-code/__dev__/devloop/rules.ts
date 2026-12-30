/**
 * Pure rules of the dev manager (issue GH-477): which PRs it may merge by itself, and what a
 * failed post-merge deploy does. No I/O here; scripts/dev/*.mjs run these after `npm run build`.
 */

/** Only Jeremy's own branches (GH-<N>/yauj/v<k>) are ever auto-merged, never other people's PRs. */
export const OWN_BRANCH = /^GH-[0-9]+\/yauj\/v[0-9]+$/

export const BLOCK_LABELS = ["needs-human", "needs-info", "blocked", "security", "epic", "hold"]

/** Paths that make a PR significant whatever else it holds: infra, data model, CI, auth, IAM, dependencies. */
const SIGNIFICANT = [
    /^amplify\//,
    /^amplify\.yml$/,
    /^ts-code\/src\/db\//,
    /^\.github\//,
    /^backend-[^/]*\.js$/,
    /^package(-lock)?\.json$/,
    /^tsconfig[^/]*\.json$/,
    /(^|\/)(auth|iam|cognito|secrets?|credentials?)([^a-z]|$)/i,
]

/** A PR is routine only when EVERY file is docs, a test, a skill or a dev script. */
const ROUTINE = [/\.md$/, /^ts-code\/__tests__\//, /^ts-code\/__dev__\//, /^\.claude\//, /^scripts\/dev\//]

export function classify(files: string[]): { class: "routine" | "significant"; reasons: string[] } {
    const reasons: string[] = []
    if (files.length === 0) reasons.push("no files")
    for (const f of files) {
        if (SIGNIFICANT.some((r) => r.test(f))) reasons.push(`${f} is infra, data, CI, auth or dependencies`)
        else if (!ROUTINE.some((r) => r.test(f))) reasons.push(`${f} is not docs, a test or dev tooling`)
    }
    return { class: reasons.length ? "significant" : "routine", reasons }
}

/** The builder states its class in `## Merge class` (first word); `## Decisions Needed` must say None. */
export function bodyFacts(body: string): { builder: string | null; decisionsNone: boolean } {
    const section = (name: string): string | null => {
        const m = new RegExp(`^##\\s+${name}\\s*$([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, "mi").exec(body || "")
        return m ? m[1].trim() : null
    }
    const mc = section("Merge class")
    const dn = section("Decisions Needed")
    const word = mc ? /^[`*_\s]*(routine|significant)/i.exec(mc) : null
    return { builder: word ? word[1].toLowerCase() : null, decisionsNone: dn !== null && /^[`*_\s-]*none\b/i.test(dn) }
}

export interface MergeInput {
    head: string
    draft: boolean
    behind: boolean
    checks: { name: string; state: string }[] // gh pr checks: SUCCESS, FAILURE, PENDING, ...
    files: string[]
    body: string
    labels: string[] // the PR's labels
    issue: { number: number; labels: string[] } | null
    killSwitch: boolean // the stem's `.off` stops rms-app (worker.ts decideSwitch); the global auto-merge.off is not read
}

/** merge or wait, with every reason. The first `merge` is followed by a 5-minute veto window (comment or label `hold`). */
export function decideMerge(x: MergeInput): { action: "merge" | "wait"; why: string[] } {
    const why: string[] = []
    if (x.killSwitch) why.push("auto-merge-rms-app.off is set (or the switch lookup did not answer)")
    if (!OWN_BRANCH.test(x.head)) why.push(`branch ${x.head} is not GH-<N>/yauj/v<k>: only Jeremy's own PRs are auto-merged`)
    if (x.draft) why.push("PR is a draft")
    if (x.behind) why.push("PR is behind alpha")
    if (x.checks.length === 0) why.push("no checks reported yet")
    for (const c of x.checks) if (c.state !== "SUCCESS" && c.state !== "SKIPPED") why.push(`check ${c.name} is ${c.state}`)
    const cls = classify(x.files)
    if (cls.class !== "routine") why.push(`class is significant (${cls.reasons[0]})`)
    const facts = bodyFacts(x.body)
    if (facts.builder !== "routine") why.push(`builder class is ${facts.builder || "missing"}, not routine`)
    if (!facts.decisionsNone) why.push("`## Decisions Needed` is not None")
    if (x.labels.includes("hold")) why.push("label hold")
    if (!x.issue) why.push("the PR names no issue (`Refs #N`)")
    else {
        if (!x.issue.labels.includes("approved")) why.push(`issue #${x.issue.number} is not approved`)
        for (const b of BLOCK_LABELS) if (x.issue.labels.includes(b)) why.push(`issue #${x.issue.number} has label ${b}`)
    }
    return { action: why.length ? "wait" : "merge", why }
}

export type RunState = "pass" | "fail" | "could-not-run"

/** One backend-cd.yml run for the merge commit -> a state. A run that is missing or cancelled COULD NOT RUN: it never reverts. */
export function runState(run: { status: string; conclusion: string | null } | null): RunState | "pending" {
    if (!run) return "could-not-run"
    if (run.status !== "completed") return "pending"
    if (run.conclusion === "success") return "pass"
    if (run.conclusion === "failure" || run.conclusion === "timed_out") return "fail"
    return "could-not-run"
}

export type PostMergeAction = "close" | "revert" | "stop-and-tell" | "tell-could-not-run" | "wait"

/**
 * What the manager does after a merge. `afterRevert` = this is the re-check of the revert itself:
 * a failure there stops everything and tells Jeremy (no second revert).
 */
export function postMergeAction(state: RunState | "pending", afterRevert: boolean): PostMergeAction {
    if (state === "pending") return "wait"
    if (state === "could-not-run") return "tell-could-not-run"
    if (state === "pass") return "close"
    return afterRevert ? "stop-and-tell" : "revert"
}

/**
 * The revert PR must undo the merged PR and nothing else: the commits to revert are the merge commit
 * (squash) or the PR's own commits, and the files the revert touches must be a subset of the PR's files.
 */
export function revertScope(prFiles: string[], revertFiles: string[]): { ok: boolean; extra: string[] } {
    const allowed = new Set(prFiles)
    const extra = revertFiles.filter((f) => !allowed.has(f))
    return { ok: revertFiles.length > 0 && extra.length === 0, extra }
}

/** Branch and title of a revert PR for merged PR `m`. Not an own `GH-<N>/yauj` branch, so it is never auto-merged by decideMerge. */
export function revertNames(m: number): { branch: string; title: string } {
    return { branch: `revert-${m}`, title: `Revert #${m} (failed post-merge deploy)` }
}

/** The marker that ends the one comment a post-merge check leaves on the issue per merged PR (issue GH-430). */
export const POST_MERGE_MARK = "<!-- post-merge:v1"

/** The comment for a post-merge result, or null when nothing ran to a verdict (could-not-run and pending post nothing, exit 3). */
export function postMergeComment(pr: number, sha: string, state: RunState | "pending"): string | null {
    if (state !== "pass" && state !== "fail") return null
    const what = state === "pass" ? "deploy and `test:integ` passed" : "deploy or `test:integ` FAILED"
    return `Post-merge check of #${pr} (${sha.slice(0, 7)}): ${what}.\n\n${POST_MERGE_MARK} pr=${pr} state=${state} -->`
}

/** True when one of the issue's comments already carries the marker of this merged PR (so a re-run posts nothing). */
export function hasPostMergeMarker(comments: string[], pr: number): boolean {
    return comments.some((c) => c.includes(`${POST_MERGE_MARK} pr=${pr} `))
}

/** True when a pull changed files that the compiled rules in ts-output/ depend on (ts-code/ or package*.json), so the clone needs `npm run build` (issue GH-440). */
export function needsRebuild(files: string[]): boolean {
    return files.some((f) => f.startsWith("ts-code/") || /^package(-lock)?\.json$/.test(f))
}

export interface SyncResult {
    status: "pulled" | "up-to-date" | "skipped"
    reason?: string
    from?: string
    to?: string
}

/** Parses `sync-clone.mjs --json` output (field `action`); anything unparseable or unknown is "skipped" (best effort, never throws). */
export function parseSyncResult(out: string): SyncResult {
    try {
        const j = JSON.parse(out)
        const str = (v: unknown) => (typeof v === "string" && v ? v : undefined)
        if (j && j.action === "pulled") return { status: "pulled", from: str(j.from), to: str(j.to) }
        if (j && j.action === "up-to-date") return { status: "up-to-date" }
        if (j && j.action === "skipped") return { status: "skipped", reason: str(j.reason) ?? "no reason given" }
        return { status: "skipped", reason: "unrecognized result" }
    } catch {
        return { status: "skipped", reason: "unparseable output" }
    }
}

export interface PrRef {
    number: number
    head: string
    body: string
    state: string // OPEN, MERGED, CLOSED
}

/** `Refs #N` / `Closes #N` / `Fixes #N` lines of a PR body name the issues it belongs to. */
const NAMES_ISSUE = (body: string, n: number): boolean => new RegExp(`\\b(?:refs|closes|fixes|resolves)\\s+#${n}\\b`, "i").test(body || "")

/**
 * One PR per issue (jyau-life #943): the open or merged PRs, other than `self`, that already belong to issue `n`.
 * A closed (unmerged) PR does not count, nor does a revert PR (`revert-<m>`): the revert flow is the one exception.
 */
export function onePrConflicts(n: number, prs: PrRef[], self: number | null = null): PrRef[] {
    return prs.filter((p) => p.number !== self && (p.state === "OPEN" || p.state === "MERGED") && !/^revert-\d+$/.test(p.head) && NAMES_ISSUE(p.body, n))
}

/**
 * True only when the failed `test:integ` log shows failing tests and EVERY failure is a DynamoDB "provisioned throughput" error
 * (the alpha tables are 1 RCU / 1 WCU, issue GH-455). False for an empty log, a log with no failing test (a deploy failure, a
 * suite that failed to run), or any failure whose text is something else. `● Console` blocks (the retry log lines) are not failures.
 */
export function isThrottleOnly(log: string): boolean {
    if (!log.trim()) return false
    if (/Test suite failed to run/i.test(log)) return false
    // Jest prints one block per failing test, headed "● <suite> › <test>".
    const blocks = log.split(/^\s*(?:\S+\s+)?(?=● )/m).filter((b) => /^● /.test(b.trimStart()))
    const failures = blocks.filter((b) => / › /.test(b.split("\n")[0]))
    if (failures.length === 0) return false
    return failures.every((b) => /provisioned throughput/i.test(b))
}
