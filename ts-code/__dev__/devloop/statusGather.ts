// Gathers the dev status record from `gh` and the governor (issue GH-470). The `gh` call is injected so tests use a fake; nothing here throws.
// The result always goes through normalizeStatus, so it has jyau-life's shape; fields rms-app has no data for stay empty.
import { BOARD_FLAGS, normalizeStatus } from "./statusRecord"

export type GhJson = (args: string[]) => unknown
type Obj = Record<string, any>

export interface GovernorInput {
    paused?: boolean
    verdict?: { allow: boolean; code?: string; reason?: string; resumeAt?: string | null } | null
    slots?: { total?: number; mine?: string[]; free?: number } | null
}

const names = (i: Obj): string[] => (Array.isArray(i?.labels) ? i.labels.map((l: any) => (typeof l === "string" ? l : l?.name)).filter(Boolean) : [])
const ms = (v: unknown): number | undefined => {
    const t = Date.parse(String(v ?? ""))
    return Number.isFinite(t) ? t : undefined
}
const list = (x: unknown): Obj[] => (Array.isArray(x) ? x.filter((e) => e && typeof e === "object") : [])
export const mergeClassOf = (body: string | null | undefined): "significant" | "routine" | null => {
    const m = /##\s*Merge class\s+(significant|routine)/i.exec(body || "")
    return m ? (m[1].toLowerCase() as "significant" | "routine") : null
}
/** The PR of an issue: branch GH-<PR>/... never names the issue, so a body that says `Refs #N`. */
export const prFor = (n: number, prs: Obj[]): Obj | null => prs.find((p) => new RegExp(`Refs #${n}\\b`).test(p.body || "")) || null

export function stageOf(labels: string[], { pr = false, merged = false, slot = false }: { pr?: boolean; merged?: boolean; slot?: boolean } = {}): string {
    const L = new Set(labels)
    if (merged) return "verifying"
    if (pr) return "pr"
    if (slot || L.has("in-progress")) return "building"
    if (L.has("approved")) return "approved"
    if (L.has("plan-proposed")) return "plan"
    if (L.has("bug") || L.has("idea") || L.has("task")) return "triaged"
    return "filed"
}

/** True when every check of a PR finished green (skipped counts). */
export function checksGreen(rollup: unknown): boolean {
    const r = list(rollup)
    return r.length > 0 && r.every((c) => ["SUCCESS", "SKIPPED", "NEUTRAL"].includes(String(c.conclusion || c.state || "")))
}

export interface Raw {
    issues: Obj[]
    prs: Obj[]
    merged: Obj[]
    closed: Obj[]
}

export function assemble(raw: Raw, gov: GovernorInput, now: number): Obj | null {
    const held = new Set((gov.slots?.mine || []).map(String))
    const latestMerged = [...raw.merged].filter((m) => ms(m.mergedAt) !== undefined).sort((a, b) => (ms(b.mergedAt) as number) - (ms(a.mergedAt) as number))[0]?.number
    const issues = raw.issues.map((i) => {
        const l = names(i)
        const pr = prFor(i.number, raw.prs)
        const mr = !pr && prFor(i.number, raw.merged)
        const stage = stageOf(l, { pr: !!pr, merged: !!mr, slot: held.has(String(i.number)) })
        const t: Obj = { filed: ms(i.createdAt) }
        if (pr) t.pr = ms(pr.createdAt)
        if (mr) t.verifying = ms(mr.mergedAt)
        const item: Obj = {
            number: i.number,
            title: i.title,
            url: i.url,
            stage,
            flags: l.filter((x) => (BOARD_FLAGS as readonly string[]).includes(x)),
            priority: ["high", "medium", "low"].find((p) => l.includes(`priority-${p}`)) || null,
            t,
            pr: pr
                ? { number: pr.number, url: pr.url, mergeClass: mergeClassOf(pr.body), body: String(pr.body || "").replace(/<!--[\s\S]*?-->/g, "").trim(), verified: checksGreen(pr.statusCheckRollup), mergeable: pr.mergeable === "MERGEABLE", draft: pr.isDraft === true }
                : null,
        }
        if (mr) item.merged = { number: (mr as Obj).number, latest: (mr as Obj).number === latestMerged }
        return item
    })
    const manualTests = raw.issues.filter((i) => names(i).includes("needs-manual-test")).map((i) => ({ number: i.number, title: i.title, since: ms(i.updatedAt) }))
    return normalizeStatus(
        {
            at: now,
            repo: "rms-app",
            mode: "full",
            paused: gov.paused === true,
            pauseReason: gov.paused ? "paused by hand (rms-dev-loop.pause)" : null,
            current: issues.filter((i) => i.stage === "building").map((i) => ({ number: i.number, title: i.title, state: "building" })),
            prs: raw.prs.map((p) => ({ number: p.number, title: p.title, url: p.url, state: "open" })),
            queue: issues.filter((i) => i.stage === "approved").map((i) => ({ number: i.number, title: i.title, state: "approved" })),
            issues,
            manualTests,
            done: raw.closed.slice(0, 5).map((c) => ({ number: c.number, title: c.title, url: c.url, shippedAt: ms(c.closedAt) })),
            slots: gov.slots ? { slots: gov.slots.total, running: (gov.slots.mine || []).length, free: gov.slots.free, verdict: gov.verdict?.allow === false ? "denied" : "ok" } : null,
            verdict: gov.verdict ? { allow: gov.verdict.allow, code: gov.verdict.code, reason: gov.verdict.reason, resumeAt: gov.verdict.resumeAt } : null,
        },
        now,
    )
}

/** One gather. Returns the record, or null when GitHub did not answer (the caller keeps the old record). Never throws. */
export function gatherStatus({ gh, governor = {}, now = Date.now() }: { gh: GhJson; governor?: GovernorInput; now?: number }): Obj | null {
    try {
        const raw: Raw = {
            issues: list(gh(["issue", "list", "--state", "open", "--limit", "200", "--json", "number,title,labels,createdAt,updatedAt,url"])),
            prs: list(gh(["pr", "list", "--state", "open", "--limit", "50", "--json", "number,title,url,body,createdAt,isDraft,mergeable,statusCheckRollup"])),
            merged: list(gh(["pr", "list", "--state", "merged", "--limit", "10", "--json", "number,title,url,body,mergedAt"])),
            closed: list(gh(["issue", "list", "--state", "closed", "--limit", "10", "--json", "number,title,url,closedAt,labels"])),
        }
        return assemble(raw, governor, now)
    } catch {
        return null
    }
}
