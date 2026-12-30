/**
 * Worker contract of the dev scripts (issue GH-460). The jyau-life Mac worker is the standard worker, but nothing requires it:
 * every function here is pure or takes its I/O as an argument, and scripts/dev/worker.mjs is the one adapter that wires it to the real disk.
 * Without a worker the RESULT line is just a log line, the spool is skipped and the manager tick revisits the PR as before.
 */
import * as fs from "fs"
import * as path from "path"

export const STEMS = { on: "auto-merge-rms-app.on", off: "auto-merge-rms-app.off" }
export const REPO_NAME = "rms-app"
export const WINDOW_MS = 5 * 60_000
export const DEFAULT_WAIT_S = 1140 // 19 min: under the worker's 22-minute kill of a post-merge command

export type Step = "announced" | "waiting" | "held" | "wait" | "dry" | "merged" | "closed"

/** The action text auto-merge.mjs prints -> the worker's step. `why` is the list printed with a `wait`. */
export function resultStep(action: string, why: string[] = []): Step {
    if (action === "veto window opened") return "announced"
    if (action === "merged") return "merged"
    if (action === "closed") return "closed"
    if (action.startsWith("dry:")) return "dry"
    if (action === "wait") {
        if (why.some((w) => /veto window still open/.test(w))) return "waiting"
        if (why.some((w) => /comment hold/.test(w))) return "held"
    }
    return "wait"
}

/** The last line of an auto-merge run (the worker reads the last `RESULT {json}` line). */
export const resultLine = (step: Step, issue: number | null): string => `RESULT ${JSON.stringify({ step, issue })}`

export type SpoolMessage =
    | { op: "schedule.add"; kind: "auto-merge"; at: number; from: number; repo: string; pr: number }
    | { op: "decide"; why: string }

/** Run auto-merge again 5 minutes after the veto window was announced (`from` = the announce time in ms). */
export const scheduleMessage = (pr: number, from: number): SpoolMessage => ({
    op: "schedule.add",
    kind: "auto-merge",
    at: from + WINDOW_MS,
    from,
    repo: REPO_NAME,
    pr,
})
export const decideMessage = (why: string): SpoolMessage => ({ op: "decide", why })

/** What to tell the worker after a step; null = nothing. `announceMs` is the veto-window comment's time. */
export function spoolFor(step: Step, pr: number, announceMs: number | null, mergedWhy = ""): SpoolMessage | null {
    if ((step === "announced" || step === "waiting") && announceMs !== null) return scheduleMessage(pr, announceMs)
    if (step === "merged") return decideMessage(mergedWhy || `merged #${pr}`)
    return null
}

export interface SpoolIo {
    exists: (p: string) => boolean
    write: (p: string, data: string) => void
    rename: (a: string, b: string) => void
}
const realIo: SpoolIo = { exists: fs.existsSync, write: (p, d) => fs.writeFileSync(p, d), rename: fs.renameSync }

/** Atomic write (temp file, then rename) of `<ms>-<pid>-<hex>.json`. Only when the spool directory exists: no directory = no worker = 'off'. */
export function writeSpool(
    dir: string,
    msg: SpoolMessage,
    { now = Date.now(), pid = process.pid, hex = "000000", io = realIo }: { now?: number; pid?: number; hex?: string; io?: SpoolIo } = {}
): "spooled" | "off" | "error" {
    try {
        if (!io.exists(dir)) return "off"
        const name = `${now}-${pid}-${hex}.json`
        const tmp = path.join(dir, `.${name}.tmp`)
        io.write(tmp, `${JSON.stringify(msg)}\n`)
        io.rename(tmp, path.join(dir, name))
        return "spooled"
    } catch {
        return "error"
    }
}

export interface SwitchState {
    stopped: boolean // auto-merge-rms-app.off: nothing merges
    dry: boolean // no .on: a dry run
    why: string
}
export type SwitchAnswer = "on" | "off" | "error"
export interface SwitchIo {
    devstate: string | null // path of devstate.mjs when installed
    ask: (devstate: string, name: string) => SwitchAnswer // `devstate.mjs switch test <name> --down fail`
    fileExists: (name: string) => boolean // ~/.claude/<name>
}

/** Exit code of `devstate.mjs switch test --down fail` -> answer: 0 on, 1 off, anything else (70 unreachable, crash) error. */
export const answerOf = (code: number | null): SwitchAnswer => (code === 0 ? "on" : code === 1 ? "off" : "error")

/**
 * The switch lookup. Only the stem's `.off` stops rms-app (the global auto-merge.off is NOT read). jyau-life's devstate first;
 * installed but not answering = no merge (fail closed); not installed = the files. Without `.on` it is a dry run.
 */
export function decideSwitch(io: SwitchIo): SwitchState {
    if (io.devstate) {
        const off = io.ask(io.devstate, STEMS.off)
        if (off === "error") return { stopped: true, dry: true, why: "devstate did not answer: no merge (fail closed)" }
        if (off === "on") return { stopped: true, dry: true, why: `switch ${STEMS.off} is on` }
        const on = io.ask(io.devstate, STEMS.on)
        if (on === "error") return { stopped: true, dry: true, why: "devstate did not answer: no merge (fail closed)" }
        return { stopped: false, dry: on !== "on", why: on === "on" ? "live" : `no ${STEMS.on}: dry run` }
    }
    if (io.fileExists(STEMS.off)) return { stopped: true, dry: true, why: `~/.claude/${STEMS.off} exists` }
    const on = io.fileExists(STEMS.on)
    return { stopped: false, dry: !on, why: on ? "live" : `no ~/.claude/${STEMS.on}: dry run` }
}

/** `--checked <pr> pass|fail|norun` -> the PR and word (no GitHub call); null when the flag is absent. Parsed BEFORE the plain PR number. */
export function parseChecked(argv: string[]): { pr: number; word: "pass" | "fail" | "norun" } | { error: string } | null {
    const i = argv.indexOf("--checked")
    if (i < 0) return null
    const pr = Number(argv[i + 1]), word = argv[i + 2]
    if (!Number.isInteger(pr) || pr <= 0 || !["pass", "fail", "norun"].includes(word)) return { error: "usage: --checked <pr> pass|fail|norun" }
    return { pr, word: word as "pass" | "fail" | "norun" }
}

/** The PR number: the first bare number that is not the value of `--wait-s`. */
export const prArg = (argv: string[]): number => Number(argv.find((a, i) => /^\d+$/.test(a) && argv[i - 1] !== "--wait-s")) || 0

/** `--wait-s N` (seconds), default 1140; a bad or missing value falls back to the default. */
export function parseWaitS(argv: string[]): number {
    const i = argv.indexOf("--wait-s")
    return (i >= 0 && Number(argv[i + 1])) || DEFAULT_WAIT_S
}
