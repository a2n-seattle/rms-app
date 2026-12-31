// The dev status record (issue GH-470, part 1 of epic #468): the one JSON record the dev site stores and the board page reads.
// Same shape as jyau-life's (modules/system/devloop.js validDevStatus), so a vendored board needs no rms-app-only branches. Fields rms-app has no data for stay empty.
// Pure. Every string and list is capped, links are github.com only, anything unexpected is dropped, nothing throws.

export const BOARD_STAGES = ["filed", "triaged", "plan", "approved", "building", "pr", "verifying", "shipped", "backlog"] as const
export const BOARD_FLAGS = ["needs-human", "needs-info", "blocked", "epic", "hold", "needs-manual-test", "rolled-back"] as const
export const T_KEYS = ["filed", "triaged", "planned", "approved", "building", "pr", "verifying", "shipped"] as const
export const VERDICT_CODES = ["ok", "paused", "pace", "weekly-cap", "session", "no-data", "stale", "pi-pressure"] as const
export const SKIP_CODES = ["stop-file", "wake-only", "overlap", "not-startable"] as const
export const MAX_ISSUES = 200

type Obj = Record<string, any>
const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x)
const str = (x: unknown, n: number): string => String(x ?? "").slice(0, n)
export const ghUrl = (u: unknown): string | null => (typeof u === "string" && /^https:\/\/github\.com\//.test(u) ? u.slice(0, 200) : null)
const int = (x: unknown): number | null => (typeof x === "number" && Number.isInteger(x) && x >= 0 && x < 1e6 ? x : null)
const pct = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 100 ? x : null)
const finite = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null)
const tm = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : undefined)
const arr = (a: unknown, n: number): any[] => (Array.isArray(a) ? a.slice(0, n) : [])
const SAFE_NAME = /^[A-Za-z0-9._-]{1,40}$/

function cost(c: unknown): Obj | undefined {
    if (!isObj(c) || (pct(c.five) === null && pct(c.weekly) === null)) return undefined
    return { five: pct(c.five), weekly: pct(c.weekly), approx: c.approx === true, ...(c.running === true ? { running: true } : {}) }
}

function item(x: unknown): Obj {
    const o = isObj(x) ? x : {}
    return { number: Number(o.number) || null, title: str(o.title, 120), state: str(o.state, 40), url: ghUrl(o.url) }
}

function issue(x: unknown): Obj {
    const o = isObj(x) ? x : {}
    const t = Object.fromEntries(T_KEYS.map((k) => [k, tm(o.t?.[k])]).filter(([, v]) => v !== undefined))
    const pr = isObj(o.pr) && int(o.pr.number)
        ? {
              number: o.pr.number,
              url: ghUrl(o.pr.url),
              mergeClass: ["significant", "routine"].includes(o.pr.mergeClass) ? o.pr.mergeClass : null,
              body: str(o.pr.body, 3000),
              verified: o.pr.verified === true,
              mergeable: o.pr.mergeable === true,
              draft: o.pr.draft === true,
          }
        : null
    const merged = isObj(o.merged) && int(o.merged.number) ? { number: o.merged.number, latest: o.merged.latest === true } : null
    return {
        number: int(o.number),
        title: str(o.title, 120),
        stage: (BOARD_STAGES as readonly string[]).includes(o.stage) ? o.stage : "filed",
        flags: arr(o.flags, 8).filter((f) => (BOARD_FLAGS as readonly string[]).includes(f)),
        priority: ["high", "medium", "low"].includes(o.priority) ? o.priority : null,
        waitingOn: int(o.waitingOn),
        order: int(o.order) || null,
        orderOf: int(o.orderOf) || null,
        ...(tm(o.fetchedAt) ? { fetchedAt: o.fetchedAt } : {}),
        ...(o.stale === true ? { stale: true } : {}),
        t,
        pr,
        ...(merged ? { merged } : {}),
        url: ghUrl(o.url),
        text: str(o.text, 3000),
        cost: cost(o.cost),
        ...(tm(o.waiver?.until) ? { waiver: { until: o.waiver.until, ignore90: o.waiver.ignore90 === true } } : {}),
    }
}

function slotsOf(s: unknown): Obj | null {
    if (!isObj(s)) return null
    const config: Obj = {}
    for (const [k, v] of Object.entries(isObj(s.config) ? s.config : {})) if (SAFE_NAME.test(k) && finite(v) !== null) config[k] = v
    const facts = isObj(s.facts)
        ? Object.fromEntries(
              (["availGb", "load5", "memFreePct"] as const).map((k) => [k, finite(s.facts[k])]).filter(([, v]) => v !== null),
          )
        : null
    return {
        slots: int(s.slots),
        running: int(s.running),
        free: int(s.free),
        verdict: str(s.verdict, 40) || null,
        tier: ["best", "medium", "worst"].includes(s.tier) ? s.tier : null,
        holder: typeof s.holder === "string" && SAFE_NAME.test(s.holder) ? s.holder : null,
        why: str(s.why, 160) || null,
        ...(Object.keys(config).length
            ? { config, configSource: Object.fromEntries(Object.keys(config).map((k) => [k, ["database", "env", "default"].includes(s.configSource?.[k]) ? s.configSource[k] : "default"])) }
            : {}),
        ...(facts ? { facts } : {}),
    }
}

function verdictOf(v: unknown): Obj | null {
    if (!isObj(v) || typeof v.allow !== "boolean") return null
    return {
        allow: v.allow,
        code: (VERDICT_CODES as readonly string[]).includes(v.code) ? v.code : "other",
        reason: str(v.reason, 200),
        resumeAt: Number.isFinite(Date.parse(v.resumeAt)) ? new Date(v.resumeAt).toISOString() : null,
    }
}

function decisionEntry(e: unknown): Obj | null {
    if (!isObj(e) || typeof e.manager !== "string" || !SAFE_NAME.test(e.manager)) return null
    return { manager: e.manager, issue: int(e.issue), pr: int(e.pr), code: str(e.code, 40), at: tm(e.at) ?? null, text: str(e.text, 240) }
}

function decisionsOf(d: unknown): Obj | null {
    if (!isObj(d)) return null
    const latest = decisionEntry(d.latest)
    if (!latest) return null
    const issues = Object.fromEntries(
        Object.entries(isObj(d.issues) ? d.issues : {})
            .slice(0, 40)
            .map(([k, v]) => [k, decisionEntry(v)])
            .filter(([k, v]) => /^\d{1,6}$/.test(k as string) && v),
    )
    return { latest, issues, recent: arr(d.recent, 20).map(decisionEntry).filter(Boolean) }
}

function ghLimitOf(g: unknown): Obj {
    const b = g as Obj
    const one = (x: any) => (x && Number.isFinite(x.remaining) && Number.isFinite(x.limit) ? { remaining: Math.max(0, Math.floor(x.remaining)), limit: Math.max(0, Math.floor(x.limit)), resetAt: tm(x.resetAt) ?? null } : null)
    const refused = isObj(b.refused) && ["graphql", "rest", "other"].includes(b.refused.kind) && tm(b.refused.resetAt) ? { kind: b.refused.kind, resetAt: tm(b.refused.resetAt) } : null
    return { graphql: one(b.graphql), rest: one(b.rest), ...(refused ? { refused } : {}), ...(b.throttled === true ? { throttled: true } : {}), ...(tm(b.syncedAt) ? { syncedAt: tm(b.syncedAt) } : {}) }
}

/** A PUT body or file -> the stored record, or null when it is not one. */
export function normalizeStatus(b: unknown, now: number = Date.now()): Obj | null {
    if (!isObj(b)) return null
    const governor = isObj(b.governor)
        ? {
              governor: {
                  full: b.governor.full === true,
                  actions: arr(b.governor.actions, 5).map((a) => str(a, 240)).filter(Boolean),
                  ...(Number.isFinite(b.governor.resumesAt) && b.governor.resumesAt > 0 ? { resumesAt: b.governor.resumesAt } : {}),
              },
          }
        : {}
    const decisions = decisionsOf(b.decisions)
    const slotAssign = isObj(b.slotAssign)
        ? {
              slotAssign: {
                  assignments: arr(b.slotAssign.assignments, 10)
                      .map((a) => ({ slot: int(a?.slot), issue: int(a?.issue), since: tm(a?.since) ?? null, why: str(a?.why, 120) }))
                      .filter((a) => a.slot && a.issue),
                  skipped: arr(b.slotAssign.skipped, 10)
                      .map((k) => ({ issue: int(k?.issue), code: (SKIP_CODES as readonly string[]).includes(k?.code) ? k.code : "other", ...(k?.code === "overlap" && int(k?.n) ? { n: int(k.n) } : {}) }))
                      .filter((k) => k.issue),
                  ...(b.slotAssign.unreadable === true ? { unreadable: true } : {}),
              },
          }
        : {}
    const placed = isObj(b.placed)
        ? Object.fromEntries(
              Object.entries(b.placed)
                  .slice(0, 50)
                  .filter(([k, v]) => /^\d{1,6}$/.test(k) && typeof v === "string" && v.startsWith("placed by rule: "))
                  .map(([k, v]) => [k, str(v, 120)]),
          )
        : {}
    return {
        at: Number.isFinite(b.at) ? b.at : now,
        repo: typeof b.repo === "string" && SAFE_NAME.test(b.repo) ? b.repo.toLowerCase() : "rms-app",
        mode: b.mode === "poc" ? "poc" : "full",
        override: isObj(b.override) && Number.isFinite(b.override.target) && Number.isFinite(b.override.until) ? { target: Math.min(100, Math.max(0, b.override.target)), until: b.override.until } : null,
        ...(typeof b.overrideNote === "string" && b.overrideNote ? { overrideNote: str(b.overrideNote, 80) } : {}),
        machinePaused: b.machinePaused === true,
        machineSince: tm(b.machineSince) ?? null,
        repoPause: isObj(b.repoPause) && b.repoPause.paused === true ? { paused: true, reason: str(b.repoPause.reason, 200) || "paused", since: tm(b.repoPause.since) ?? null } : null,
        ...governor,
        unsafe: b.unsafe === true,
        killSwitch: b.killSwitch === true,
        ...(tm(b.fullAt) ? { fullAt: b.fullAt } : {}),
        ...(tm(b.partialAt) ? { partialAt: b.partialAt } : {}),
        ...(["ok", "down"].includes(b.cache) ? { cache: b.cache } : {}),
        ...(decisions ? { decisions } : {}),
        ...slotAssign,
        ...(isObj(b.tasks) ? { tasks: { live: int(b.tasks.live), stale: int(b.tasks.stale) } } : {}),
        ...(isObj(b.processes)
            ? { processes: { managers: int(b.processes.managers), managerMb: int(b.processes.managerMb), watches: int(b.processes.watches), strays: int(b.processes.strays), killedToday: int(b.processes.killedToday), dryRun: b.processes.dryRun === true } }
            : {}),
        ...(isObj(b.ghLimit) ? { ghLimit: ghLimitOf(b.ghLimit) } : {}),
        ...(Array.isArray(b.closedInOrder) && b.closedInOrder.length
            ? { closedInOrder: b.closedInOrder.filter((k: unknown) => typeof k === "string" && /^[A-Za-z][\w.-]{0,60}#\d{1,6}$/.test(k)).slice(0, 20) }
            : {}),
        ...(Object.keys(placed).length ? { placed } : {}),
        ...(Array.isArray(b.unlisted) && b.unlisted.length ? { unlisted: b.unlisted.map(int).filter((n: number | null) => n && n > 0).slice(0, 20) } : {}),
        ...(typeof b.autostart === "boolean" ? { autostart: b.autostart } : {}),
        ...(typeof b.hasIssues === "boolean" ? { hasIssues: b.hasIssues } : {}),
        ...(typeof b.isPrivate === "boolean" ? { isPrivate: b.isPrivate } : {}),
        paused: Boolean(b.paused),
        pauseReason: str(b.pauseReason, 200) || null,
        current: arr(b.current, 5).map(item),
        prs: arr(b.prs, 20).map(item),
        queue: arr(b.queue, 20).map(item),
        runs: arr(b.runs, 10)
            .map((x) => ({ number: int(x?.number), title: str(x?.title, 120), started: tm(x?.started), lastCommit: tm(x?.lastCommit), worktree: x?.worktree === true }))
            .filter((r) => r.number),
        issues: (Array.isArray(b.issues) ? b.issues : []).map(issue).filter((i) => i.number).slice(0, MAX_ISSUES),
        slots: slotsOf(b.slots),
        verdict: verdictOf(b.verdict),
        manualTests: arr(b.manualTests, 20)
            .map((x) => ({ number: int(x?.number), title: str(x?.title, 120), since: tm(x?.since), text: str(x?.text, 3000) }))
            .filter((i) => i.number),
        done: arr(b.done, 10)
            .map((x) => ({ number: int(x?.number), title: str(x?.title, 120), url: ghUrl(x?.url), shippedAt: tm(x?.shippedAt), approvedAt: tm(x?.approvedAt), cost: cost(x?.cost) }))
            .filter((i) => i.number),
    }
}
