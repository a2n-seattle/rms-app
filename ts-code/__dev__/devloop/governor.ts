/**
 * Pure rules of rms-app's own dev governor and tick (issue GH-428): may the manager start a build right now,
 * and what does one tick say. No I/O here; scripts/dev/governor.mjs and tick.mjs read the files and call these.
 * Everything fails OPEN on missing or unreadable data (the manager must run alone, with jyau-life off),
 * except the pause file, which always wins.
 */

export const HOUR = 3_600_000
export const WEEK = 7 * 24 * HOUR

export const POLICY = {
    zone: "America/Los_Angeles",
    firstHour: 8,
    lastHour: 13,
    hourStep: 3,
    weekMax: 100,
    sessionCeiling: 90,
    usageMaxAgeMs: 15 * 60_000,
    grantMaxAgeMs: 6 * HOUR,
    slotMaxAgeMs: 15 * 60_000,
    defaultSlots: 1,
    defaultMacBudget: 3,
}

export interface Usage {
    at?: number
    five_hour?: { used_percentage?: number; resets_at?: number }
    seven_day?: { used_percentage?: number; resets_at?: number }
}
export type Grants = Record<string, { manager?: string; at?: number | string; via?: string }>
export type SlotState = { holders?: Record<string, { at?: number }> }

/** Epoch seconds or milliseconds -> milliseconds. */
export const toMs = (t: number): number => (t < 1e12 ? t * 1000 : t)

const partsOf = (ms: number, zone: string): { weekday: string; hour: number } => {
    const f = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "numeric", hourCycle: "h23" })
    const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
    return { weekday: p.weekday, hour: Number(p.hour) }
}

/** Allowed weekly total: +hourStep % at each hour firstHour..lastHour (Pacific) on Mon-Fri, a running total capped at weekMax. */
export function allowedWeekPct(now: number, resetMs: number, policy = POLICY): number {
    const start = resetMs - WEEK
    let pct = 0
    for (let t = Math.ceil(start / HOUR) * HOUR; t <= now && t < resetMs; t += HOUR) {
        const { weekday, hour } = partsOf(t, policy.zone)
        if (!["Mon", "Tue", "Wed", "Thu", "Fri"].includes(weekday)) continue
        if (hour >= policy.firstHour && hour <= policy.lastHour) pct += policy.hourStep
    }
    return Math.min(policy.weekMax, pct)
}

export interface Pace {
    ok: boolean
    code: "ok" | "usage-pace" | "no-usage"
    detail: string
}

/** Missing, unparseable or stale usage data = no pace limit (fail open). */
export function paceDecision(usage: Usage | null, now: number, policy = POLICY): Pace {
    if (!usage || typeof usage !== "object") return { ok: true, code: "no-usage", detail: "no usage file, no pace limit" }
    if (typeof usage.at !== "number" || now - toMs(usage.at) > policy.usageMaxAgeMs)
        return { ok: true, code: "no-usage", detail: "usage reading is stale, no pace limit" }
    const five = usage.five_hour?.used_percentage
    if (typeof five === "number" && five >= policy.sessionCeiling)
        return { ok: false, code: "usage-pace", detail: `5-hour session at ${five}% (ceiling ${policy.sessionCeiling}%)` }
    const week = usage.seven_day
    if (typeof week?.used_percentage === "number" && typeof week.resets_at === "number") {
        const allowed = allowedWeekPct(now, toMs(week.resets_at), policy)
        if (week.used_percentage >= allowed)
            return { ok: false, code: "usage-pace", detail: `week at ${week.used_percentage}%, allowed ${allowed}% by now` }
    }
    return { ok: true, code: "ok", detail: "within pace" }
}

/** Entries of the shared grants file that are live: an object with a parseable `at` younger than grantMaxAgeMs. Read only. */
export function liveGrants(grants: unknown, now: number, policy = POLICY): { live: string[]; ignored: string[] } {
    const live: string[] = []
    const ignored: string[] = []
    if (!grants || typeof grants !== "object" || Array.isArray(grants)) return { live, ignored }
    for (const [key, v] of Object.entries(grants as Grants)) {
        const raw = v && typeof v === "object" ? v.at : undefined
        const at = typeof raw === "string" ? Date.parse(raw) : typeof raw === "number" ? toMs(raw) : NaN
        if (Number.isNaN(at) || now - at > policy.grantMaxAgeMs) ignored.push(key)
        else live.push(key)
    }
    return { live, ignored }
}

export interface Slots {
    total: number
    mine: string[]
    others: string[]
    ignored: string[]
    free: number
    macFree: number
}

/** Own held slots (stale ones dropped), grants of other managers counted against the Mac budget (rms-app's own `rms-app#N` keys are not). */
export function slotsView(
    state: SlotState | null,
    grants: unknown,
    now: number,
    opts: { total?: number; macBudget?: number } = {},
    policy = POLICY,
): Slots {
    const total = opts.total ?? policy.defaultSlots
    const macBudget = opts.macBudget ?? policy.defaultMacBudget
    const holders = state && typeof state === "object" && state.holders && typeof state.holders === "object" ? state.holders : {}
    const mine = Object.entries(holders)
        .filter(([, v]) => v && typeof v.at === "number" && now - v.at <= policy.slotMaxAgeMs)
        .map(([k]) => k)
    const g = liveGrants(grants, now, policy)
    const others = g.live.filter((k) => !k.startsWith("rms-app#"))
    return {
        total,
        mine,
        others,
        ignored: g.ignored,
        free: Math.max(0, total - mine.length),
        macFree: Math.max(0, macBudget - others.length - mine.length),
    }
}

export interface Decision {
    decision: "start" | "wait"
    reason: "ok" | "pause" | "usage-pace" | "no-slot" | "mac-budget" | "already-running"
    detail: string
}

export function canStart(n: number, input: { paused: boolean; pace: Pace; slots: Slots }): Decision {
    const key = String(n)
    if (input.paused) return { decision: "wait", reason: "pause", detail: "pause file is set" }
    if (input.slots.mine.includes(key)) return { decision: "wait", reason: "already-running", detail: `#${n} already holds a slot` }
    if (!input.pace.ok) return { decision: "wait", reason: "usage-pace", detail: input.pace.detail }
    if (input.slots.free === 0) return { decision: "wait", reason: "no-slot", detail: `${input.slots.mine.length}/${input.slots.total} slots in use` }
    if (input.slots.macFree === 0)
        return { decision: "wait", reason: "mac-budget", detail: `shared builder budget used by ${input.slots.others.join(", ") || "own builds"}` }
    return { decision: "start", reason: "ok", detail: input.pace.detail }
}

export interface Verdict {
    line: string
    code: 0 | 1
}

/**
 * One tick line. `issues` = approved, unblocked issue numbers in order (null = could not read them);
 * `decide` = canStart for one number. A read that fails prints WORK: a failure must never hide work.
 */
export function tickVerdict(input: { paused: boolean; issues: number[] | null; decide: (n: number) => Decision }): Verdict {
    if (input.paused) return { line: "PAUSED", code: 1 }
    if (input.issues === null) return { line: "WORK: could not read the approved issues, look yourself", code: 0 }
    if (input.issues.length === 0) return { line: "IDLE", code: 1 }
    const first = input.decide(input.issues[0])
    if (first.decision === "start") return { line: `WORK: build ${input.issues[0]}`, code: 0 }
    const text = `${first.reason}: ${first.detail}`
    if (first.reason === "pause") return { line: "PAUSED", code: 1 }
    if (first.reason === "no-slot" || first.reason === "mac-budget" || first.reason === "already-running")
        return { line: `WAITING ${text} (next build #${input.issues[0]})`, code: 1 }
    return { line: `DENIED ${text} (next build #${input.issues[0]})`, code: 1 }
}
