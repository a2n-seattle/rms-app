import { MAX_TURNS, parseTranscript, scrub, toolLabel } from "../../../__dev__/devloop/transcript"

const line = (o: unknown) => JSON.stringify(o)

describe("scrub", () => {
    it("removes bearer tokens, vendor tokens, key=value secrets, URL passwords and long opaque strings", () => {
        expect(scrub("see Bearer abcdef1234567890xyz here")).toBe("see Bearer [removed] here")
        expect(scrub("Authorization: Bearer abcdef1234567890xyz")).not.toContain("abcdef1234567890xyz")
        expect(scrub("key sk-ant-api03-abcdefghijklmnopqrstuv end")).toBe("key [removed] end")
        expect(scrub("ghp_abcdefghijklmnopqrstuvwxyz0123")).toBe("[removed]")
        expect(scrub("RMS_PASSWORD=hunter2 next")).toBe("RMS_PASSWORD=[removed] next")
        expect(scrub("token: abc123")).toBe("token: [removed]")
        expect(scrub("clone https://user:pw@example.com/repo.git")).toBe("clone https://[removed]@example.com/repo.git")
        expect(scrub(`hash ${"a1".repeat(30)}`)).toBe("hash [removed]")
        expect(scrub("AKIAABCDEFGHIJKLMNOP")).toBe("[removed]")
    })
    it("keeps ordinary text and a short word", () => {
        expect(scrub("merged #477, checks green")).toBe("merged #477, checks green")
        expect(scrub(undefined)).toBe("")
    })
})

describe("toolLabel", () => {
    it("is one scrubbed line", () => {
        expect(toolLabel({ name: "Bash", input: { command: "node scripts/dev/tick.mjs\nsecond line" } })).toBe("Bash: node scripts/dev/tick.mjs")
        expect(toolLabel({ name: "Bash", input: { command: "curl -H 'Authorization: Bearer abcdef1234567890xyz'" } })).not.toContain("abcdef1234567890xyz")
        expect(toolLabel({ name: "Read" })).toBe("Read")
    })
})

describe("parseTranscript", () => {
    const jsonl = [
        line({ type: "user", message: { content: "Please build #472" } }),
        line({ type: "assistant", message: { content: [{ type: "text", text: "On it. token=abc123secret" }, { type: "tool_use", name: "Bash", input: { command: "gh issue view 472" } }] } }),
        line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "SECRET OUTPUT sk-abcdefghijklmnopqrstuv" }] } }),
        line({ type: "assistant", message: { content: [{ type: "text", text: "Done." }] } }),
        line({ type: "user", isMeta: true, message: { content: "meta" } }),
        line({ type: "user", isSidechain: true, message: { content: "sub-agent talk" } }),
        line({ type: "user", message: { content: "<system-reminder>x</system-reminder>" } }),
        "not json",
        line({ type: "summary" }),
    ].join("\n")

    it("returns what was said and each tool call as one line, never a tool output", () => {
        const turns = parseTranscript(jsonl)
        expect(turns).toEqual([
            { role: "me", text: "Please build #472", actions: [] },
            { role: "bot", text: "On it. token=[removed]\n\nDone.", actions: [{ label: "Bash: gh issue view 472", ok: true }] },
        ])
        expect(JSON.stringify(turns)).not.toMatch(/SECRET OUTPUT|sk-abcdef/)
    })
    it("keeps at most the last N turns (60 by default)", () => {
        const many = Array.from({ length: 100 }, (_, i) => line({ type: "user", message: { content: `message ${i}` } })).join("\n")
        const turns = parseTranscript(many)
        expect(MAX_TURNS).toBe(60)
        expect(turns).toHaveLength(60)
        expect(turns[0].text).toBe("message 40")
        expect(turns[59].text).toBe("message 99")
        expect(parseTranscript(many, 3).map((t) => t.text)).toEqual(["message 97", "message 98", "message 99"])
    })
    it("handles an empty or cut-off tail", () => {
        expect(parseTranscript("")).toEqual([])
        expect(parseTranscript('ial","x":1}\n' + line({ type: "user", message: { content: "hi" } }))).toEqual([{ role: "me", text: "hi", actions: [] }])
    })
})
