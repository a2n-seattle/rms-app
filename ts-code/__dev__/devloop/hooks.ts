/**
 * Pure rules of rms-app's dev-manager hooks (issue GH-429). The CLIs in scripts/dev/hooks/ read the hook JSON on stdin,
 * call these, and exit 0 (allow) or 2 (block, reason on stderr). Only the builder launch fails CLOSED; everything else fails open.
 */

export interface HookPayload {
    tool_name?: string
    tool_input?: Record<string, unknown>
}

export interface Block {
    block: boolean
    reason?: string
}

/** The issue a builder prompt names: `issue #N`, then `#N`, then a bare number in the description. */
export function issueOf(input: Record<string, unknown> = {}): number | null {
    const text = `${input.prompt || ""}\n${input.description || ""}`
    const m = /\bissue\s*#?\s*(\d{1,6})\b/i.exec(text) || /#(\d{1,6})\b/.exec(text) || /\b(\d{1,6})\b/.exec(String(input.description || ""))
    return m ? Number(m[1]) : null
}

/** Jeremy's kill switch `auto-merge-rms-app.off` (and the old global `auto-merge.off`): a Claude session never creates, moves or edits it (rm = clearing it is his too). */
export const KILL_SWITCH_CMD = /(?:\b(?:touch|rm|mv|cp|tee|ln)\b[^|;&\n]*\s|>>?\s*)\S*auto-merge(?:-rms-app)?\.off\b/

export interface Slots {
    mine: string[]
}

/**
 * `slots` = the governor's `slots` JSON (null = it did not answer). A builder launch needs a slot held for its issue,
 * which `governor.mjs can-start <N>` claims when it says start. No number, no answer, no slot = blocked.
 */
export function decideHook(payload: HookPayload | null, slots: Slots | null): Block {
    const tool = payload?.tool_name
    const input = payload?.tool_input || {}
    if (tool === "Bash" && KILL_SWITCH_CMD.test(String(input.command || ""))) {
        return { block: true, reason: "Blocked: `auto-merge-rms-app.off` (or `auto-merge.off`) is Jeremy's kill switch; a Claude session never sets or clears it. Ask him to run it himself." }
    }
    if (tool !== "Agent" || input.subagent_type !== "builder") return { block: false }
    const n = issueOf(input)
    if (!n) return { block: true, reason: "Blocked: no issue number in the builder prompt, so no slot can be checked. Name it as `issue #N`." }
    if (!slots || !Array.isArray(slots.mine)) {
        return { block: true, reason: `Blocked: the governor did not answer, so no slot for #${n} can be confirmed. Run \`node scripts/dev/governor.mjs can-start ${n}\`.` }
    }
    if (!slots.mine.includes(String(n))) {
        return { block: true, reason: `Blocked: no build slot held for #${n}. Run \`node scripts/dev/governor.mjs can-start ${n}\` (exit 0 = start) before launching the builder.` }
    }
    return { block: false }
}

/** Only the long-output npm commands are wrapped: optional `cd <dir> &&`, then `npm run build|test|test:unit|test:integ`. Pipes, redirects and `;` leave it alone. */
const TRIM_CMD = /^(?:cd\s+(?:"[^"]+"|'[^']+'|[^\s;&|<>$`]+)\s+&&\s+)?npm\s+(?:run\s+(?:test|test:unit|test:integ|build)|test)(?:\s+[^;&|<>$`\n]*)?$/

export const TAIL_LINES = 100

export const shq = (s: string): string => `'${String(s).replace(/'/g, `'\\''`)}'`

export function trimMatches(command: unknown): boolean {
    return typeof command === "string" && TRIM_CMD.test(command.trim())
}

/** PreToolUse answer that reroutes a matching Bash command through the trim wrapper, or null = leave it alone. */
export function trimRewrite(payload: HookPayload | null, self: string): Record<string, unknown> | null {
    if (payload?.tool_name !== "Bash") return null
    const command = payload.tool_input?.command
    if (!trimMatches(command)) return null
    const updated = { ...payload.tool_input, command: `node ${shq(self)} --run -- ${shq(String(command).trim())}` }
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: updated } }
}

const FAIL_LINE = /^\s*(?:●\s|FAIL\b|✕|✖|×|not ok\b)/
const SUMMARY_LINE = /^\s*(?:Tests:|Test Suites:|Snapshots:|Time:|ℹ\s+(?:tests|pass|fail))/

/** What Claude reads of a long run: failing names, summary lines, the last `tail` lines and the log path; short output passes whole. */
export function trim(text: string, logPath: string, code: number, tail = TAIL_LINES): string {
    const lines = String(text).replace(/\r/g, "\n").split("\n")
    if (lines.length <= tail + 20) return `${lines.join("\n").trimEnd()}\n[exit ${code}; full log ${logPath}]\n`
    const dedupe = (xs: string[]) => [...new Set(xs.map((l) => l.trimEnd()))]
    const fails = dedupe(lines.filter((l) => FAIL_LINE.test(l))).slice(0, 40)
    const sums = dedupe(lines.filter((l) => SUMMARY_LINE.test(l))).slice(0, 20)
    const out: string[] = []
    if (fails.length) out.push("--- failing ---", ...fails)
    if (sums.length) out.push("--- summary ---", ...sums)
    out.push(`--- last ${tail} of ${lines.length} lines ---`, ...lines.slice(-tail))
    out.push(`[exit ${code}; full log ${logPath}]`)
    return `${out.join("\n")}\n`
}

export const MAX_LINES = 50

export const RULES = [
    "Hard rules (kept after compaction):",
    "- Never create or clear `~/.claude/auto-merge.off` (Jeremy's kill switch); never push to `alpha` directly (PRs only, `Refs #N`, never `Closes`).",
    "- Branch from `origin/alpha`; branch `GH-<PR number>/yauj/v<k>` (PR number predicted before creating); worktree `~/Documents/rms-app-wt/issue-<N>`.",
    "- Never build an unapproved issue; a build starts only after `node scripts/dev/governor.mjs can-start <N>` says start; say `done <N>` when finished.",
    "- Every change ships with a test (`ts-code/__tests__/unit/`); the task is done only when every PR check is green (CI checks policy).",
    "- Significant PRs (`amplify/`, `ts-code/src/db/`, `.github/`, auth, IAM, dependencies, `.claude/settings.json`) are merged by Jeremy.",
]

/** The SessionStart text: the rules, the head of the work order and the tick line, at most MAX_LINES. */
export function compactText(workOrder: string, tickLine: string): string {
    const order = String(workOrder || "")
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => /#\d+/.test(l))
        .slice(0, 8)
    const out = [...RULES]
    if (order.length) out.push("Work order:", ...order.map((l) => `- ${l}`))
    if (tickLine) out.push(`Tick: ${tickLine}`)
    return `${out.slice(0, MAX_LINES).join("\n")}\n`
}

/** Files the syntax hook checks with `node --check`. */
export const shouldSyntaxCheck = (file: unknown): boolean => typeof file === "string" && /\.m?js$/.test(file)
