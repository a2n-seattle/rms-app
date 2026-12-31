/**
 * The manager's Claude transcript as a short list of chat turns (issue GH-472). Tool OUTPUTS are never sent: a user entry that holds only a
 * tool result is dropped, and a tool call is ONE scrubbed line. Every string goes through `scrub`.
 */

export const MAX_TURNS = 60
const PATTERNS: Array<[RegExp, string]> = [
    [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [removed]"],
    [/\bsk-[A-Za-z0-9_-]{16,}/g, "[removed]"],
    [/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{16,}/g, "[removed]"],
    [/\bya29\.[A-Za-z0-9._-]{20,}/g, "[removed]"],
    [/\bAKIA[A-Z0-9]{12,}/g, "[removed]"],
    // a URL with a password (scheme://user:pass@host)
    [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, "$1[removed]@"],
    // key=value secrets
    [/\b([\w-]*(?:token|secret|password|passwd|api[_-]?key|auth)[\w-]*)(\s*[=:]\s*)\S+/gi, "$1$2[removed]"],
    // long opaque strings: hex of 40+, or 32+ characters mixing letters and digits
    [/\b[0-9a-f]{40,}\b/gi, "[removed]"],
    [/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g, "[removed]"],
]
/** Removes secrets from a string: tokens, key=value secrets, URL passwords, long opaque strings. */
export const scrub = (text: unknown): string => PATTERNS.reduce((t, [re, to]) => t.replace(re, to), String(text ?? ""))

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const oneLine = (s: unknown, n = 140) => clip(scrub(String(s ?? "").split("\n")[0].trim()), n)

export interface Turn {
    role: "me" | "bot"
    text: string
    actions: Array<{ label: string; ok: boolean }>
}

/** One tool call -> one scrubbed line ("Bash: node scripts/dev/auto-merge.mjs 502"). */
export function toolLabel(block: any): string {
    const name = String(block?.name || "tool").slice(0, 40)
    const i = block?.input && typeof block.input === "object" ? block.input : {}
    const pick = i.command ?? i.file_path ?? i.path ?? i.pattern ?? i.description ?? i.prompt ?? i.query ?? i.url ?? i.skill ?? ""
    return pick ? `${name}: ${oneLine(pick)}` : name
}

/** Harness text that Jeremy did not type (reminders, loop wakeups, hand-backs, interrupts). */
export const isMachineText = (t: string): boolean =>
    /^\s*<(command-|local-command|system-reminder|task-notification|tool-use|task|subagent)/i.test(t) ||
    /^\s*(?:#\s*\/loop\b|\/(?:loop|dev-loop)\b|Base directory for this skill|\[Request interrupted|Caveat:|Stop hook feedback)/i.test(t)

/** JSONL text of a Claude Code transcript -> at most `max` turns. Unparseable lines are skipped. */
export function parseTranscript(jsonl: string, max = MAX_TURNS): Turn[] {
    const turns: Turn[] = []
    let cur: Turn | null = null
    const flush = () => {
        if (cur && (cur.text || cur.actions.length)) turns.push(cur)
        cur = null
    }
    for (const line of String(jsonl || "").split("\n")) {
        if (!line.trim()) continue
        let e: any
        try {
            e = JSON.parse(line)
        } catch {
            continue
        }
        if (!e || e.isSidechain || e.isMeta || (e.type !== "user" && e.type !== "assistant")) continue
        const c = e.message?.content
        if (e.type === "user") {
            const parts: string[] = typeof c === "string" ? [c] : Array.isArray(c) ? c.filter((b: any) => b?.type === "text").map((b: any) => String(b.text)) : []
            const text = parts.join("\n").trim()
            if (!text || isMachineText(text)) continue // a tool result (no text block) or a harness message
            flush()
            turns.push({ role: "me", text: clip(scrub(text), 4000), actions: [] })
        } else {
            if (!cur) cur = { role: "bot", text: "", actions: [] }
            for (const b of Array.isArray(c) ? c : typeof c === "string" ? [{ type: "text", text: c }] : []) {
                if (b?.type === "text" && String(b.text || "").trim()) cur.text = clip(`${cur.text ? `${cur.text}\n\n` : ""}${scrub(String(b.text).trim())}`, 4000)
                else if (b?.type === "tool_use") cur.actions.push({ label: toolLabel(b), ok: true })
            }
        }
    }
    flush()
    return turns.slice(-max).map((t) => (t.actions.length > 40 ? { ...t, actions: t.actions.slice(-40) } : t))
}
