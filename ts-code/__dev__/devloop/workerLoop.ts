/**
 * The pure parts of the rms-app dev worker (issue GH-472): the stand-down rule, the contract steps (what to do with a spool message and
 * with a script's exit code), the wake rule. worker/index.mjs wires them to the real disk, launchctl and child processes.
 */
import type { SwitchState } from "./worker"

export const LIFE_WORKER_LABEL = "com.jyau.life-worker"
export const WAKE_MIN_GAP_MS = 10 * 60_000
export const WAKE_TEXT = "Dev worker: there is work waiting. Run /dev-loop."

export interface StandDownInput {
    /** `launchctl list com.jyau.life-worker` answered (the label is loaded). */
    launchdLoaded: boolean
    /** The pid in the jyau-life spool's ownership marker (`~/.claude/worker-spool/.owner`), or null when there is none. */
    ownerPid: number | null
    pidAlive: (pid: number) => boolean
}
/** Why this worker must not run (the jyau-life worker is present), or null when it may. */
export function standDownReason(i: StandDownInput): string | null {
    if (i.launchdLoaded) return `the jyau-life worker is loaded (launchd label ${LIFE_WORKER_LABEL}); it stays the worker on this machine`
    if (i.ownerPid !== null && i.pidAlive(i.ownerPid)) return `the jyau-life worker owns the spool (pid ${i.ownerPid} is running)`
    return null
}

/** The last `RESULT {json}` line of a script run; null when there is none or it is not valid. */
export function lastResult(output: string): { step: string; issue: number | null } | null {
    let found: { step: string; issue: number | null } | null = null
    for (const line of String(output || "").split("\n")) {
        const m = /^RESULT (\{.*\})\s*$/.exec(line)
        if (!m) continue
        try {
            const j = JSON.parse(m[1])
            if (typeof j?.step === "string") found = { step: j.step, issue: Number.isInteger(j.issue) ? j.issue : null }
        } catch {
            /* skip */
        }
    }
    return found
}

export type SpoolAction =
    | { kind: "auto-merge"; pr: number; due: boolean }
    | { kind: "post-merge"; pr: number }
    | { kind: "bad"; why: string }

/** What one spool message asks the worker to do (see docs/dev-loop-reference.md "Worker contract"). */
export function spoolAction(msg: any, now: number): SpoolAction {
    if (msg?.op === "schedule.add" && msg.kind === "auto-merge" && msg.repo === "rms-app" && Number.isInteger(msg.pr) && msg.pr > 0 && Number.isFinite(msg.at))
        return { kind: "auto-merge", pr: msg.pr, due: msg.at <= now }
    if (msg?.op === "decide" && typeof msg.why === "string") {
        const m = /\bmerged #(\d+)\b/.exec(msg.why)
        if (m) return { kind: "post-merge", pr: Number(m[1]) }
        return { kind: "bad", why: "decide without a merged PR number" }
    }
    return { kind: "bad", why: "not a known message" }
}

/** Auto-merge never runs while the stem's `.off` switch is on (or the switch cannot be read). */
export const mayAutoMerge = (s: SwitchState): boolean => !s.stopped

/** post-merge-check exit code -> the word for `auto-merge.mjs --checked` (0 pass, 1 fail, 3 and anything else norun). */
export const checkedWord = (code: number | null): "pass" | "fail" | "norun" => (code === 0 ? "pass" : code === 1 ? "fail" : "norun")

/** Wake the manager only for a WORK tick (exit 0), and not again within `WAKE_MIN_GAP_MS` for the same tick line. */
export function shouldWake(tick: { code: number | null; line: string }, last: { line: string; at: number } | null, now: number): boolean {
    if (tick.code !== 0) return false
    return !(last && last.line === tick.line && now - last.at < WAKE_MIN_GAP_MS)
}

/** The spool file names to look at, oldest first; dotfiles, temp files and `.bad` files are not messages. */
export const spoolFiles = (names: string[]): string[] => names.filter((n) => /^\d+-\d+-[0-9a-f]+\.json$/.test(n)).sort()
