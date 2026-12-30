import * as fs from "fs"
import * as path from "path"
import {
    MAX_LINES,
    RULES,
    TAIL_LINES,
    compactText,
    decideHook,
    issueOf,
    shouldSyntaxCheck,
    shq,
    trim,
    trimMatches,
    trimRewrite,
} from "../../../__dev__/devloop/hooks"

const builder = (prompt: string, description = "") => ({ tool_name: "Agent", tool_input: { subagent_type: "builder", prompt, description } })

describe("issueOf", () => {
    it("prefers `issue #N`, then `#N`, then a number in the description", () => {
        expect(issueOf({ prompt: "Build issue #429 now (see #12)" })).toBe(429)
        expect(issueOf({ prompt: "plan in #430" })).toBe(430)
        expect(issueOf({ prompt: "go", description: "Build 428" })).toBe(428)
    })
    it("returns null when no number is named", () => {
        expect(issueOf({ prompt: "just do it", description: "builder" })).toBeNull()
        expect(issueOf()).toBeNull()
    })
})

describe("decideHook", () => {
    it("allows a builder while a slot is held for its issue", () => {
        expect(decideHook(builder("issue #429"), { mine: ["429"] })).toEqual({ block: false })
    })
    it("blocks a builder with no slot for that issue", () => {
        const r = decideHook(builder("issue #429"), { mine: ["428"] })
        expect(r.block).toBe(true)
        expect(r.reason).toContain("no build slot held for #429")
        expect(r.reason).toContain("can-start 429")
    })
    it("fails closed when the governor did not answer or the prompt names no issue", () => {
        expect(decideHook(builder("issue #429"), null).reason).toContain("did not answer")
        expect(decideHook(builder("issue #429"), {} as never).block).toBe(true)
        expect(decideHook(builder("no number"), { mine: ["429"] }).reason).toContain("no issue number")
    })
    it("leaves other agents and tools alone", () => {
        expect(decideHook({ tool_name: "Agent", tool_input: { subagent_type: "lookup", prompt: "x" } }, null)).toEqual({ block: false })
        expect(decideHook({ tool_name: "Edit", tool_input: {} }, null)).toEqual({ block: false })
        expect(decideHook(null, null)).toEqual({ block: false })
    })
    it("blocks writing or removing Jeremy's kill switch, but not reading it", () => {
        for (const command of [
            "touch ~/.claude/auto-merge.off",
            "touch ~/.claude/auto-merge-rms-app.off",
            "rm -f ~/.claude/auto-merge-rms-app.off",
            "rm -f /Users/jyau/.claude/auto-merge.off",
            "echo x > ~/.claude/auto-merge.off",
            "mv a ~/.claude/auto-merge.off",
        ]) {
            expect(decideHook({ tool_name: "Bash", tool_input: { command } }, null).block).toBe(true)
        }
        expect(decideHook({ tool_name: "Bash", tool_input: { command: "ls ~/.claude/auto-merge.off" } }, null).block).toBe(false)
        expect(decideHook({ tool_name: "Bash", tool_input: { command: "cat ~/.claude/auto-merge.on" } }, null).block).toBe(false)
        expect(decideHook({ tool_name: "Bash", tool_input: { command: "cat ~/.claude/auto-merge-rms-app.on" } }, null).block).toBe(false)
    })
})

describe("trimMatches / trimRewrite", () => {
    it("matches the long npm commands only", () => {
        for (const c of ["npm run build", "npm run test:unit", "npm test", "npm run test:integ -- --silent", "cd /x/y && npm run build"])
            expect(trimMatches(c)).toBe(true)
        for (const c of ["npm run build | tail", "npm run build; ls", "npm install", "echo npm test", "npm run build:gen2 > out", 5, undefined])
            expect(trimMatches(c)).toBe(false)
    })
    it("rewrites a match through the wrapper and keeps the other input fields", () => {
        const r = trimRewrite({ tool_name: "Bash", tool_input: { command: "npm run build", description: "d" } }, "/h/trim.mjs") as any
        expect(r.hookSpecificOutput.permissionDecision).toBe("allow")
        expect(r.hookSpecificOutput.updatedInput).toEqual({ command: "node '/h/trim.mjs' --run -- 'npm run build'", description: "d" })
    })
    it("returns null for other tools and other commands", () => {
        expect(trimRewrite({ tool_name: "Edit", tool_input: { command: "npm run build" } }, "/x")).toBeNull()
        expect(trimRewrite({ tool_name: "Bash", tool_input: { command: "ls" } }, "/x")).toBeNull()
        expect(trimRewrite(null, "/x")).toBeNull()
    })
    it("quotes single quotes", () => {
        expect(shq("it's")).toBe("'it'\\''s'")
    })
})

describe("trim", () => {
    it("passes short output whole, with the exit code and log path", () => {
        expect(trim("a\nb\n", "/l.log", 0)).toBe("a\nb\n[exit 0; full log /l.log]\n")
    })
    it("keeps failures, summary and the tail of long output", () => {
        const body = [
            "noise 0",
            "FAIL ts-output/__tests__/unit/x.test.js",
            "  ● thing › breaks",
            ...Array.from({ length: 300 }, (_, i) => `line ${i}`),
            "Tests:       1 failed, 390 passed, 391 total",
            "Time:        4.2 s",
        ].join("\n")
        const out = trim(body, "/l.log", 1)
        expect(out).toContain("--- failing ---\nFAIL ts-output/__tests__/unit/x.test.js\n  ● thing › breaks")
        expect(out).toContain("--- summary ---\nTests:       1 failed, 390 passed, 391 total\nTime:        4.2 s")
        expect(out).toContain(`--- last ${TAIL_LINES} of 305 lines ---`)
        expect(out).toContain("line 299")
        expect(out).not.toContain("line 10\n")
        expect(out.endsWith("[exit 1; full log /l.log]\n")).toBe(true)
    })
})

describe("compactText", () => {
    it("lists the rules, only work-order lines with an issue, and the tick", () => {
        const t = compactText("1. rms-app#429\nnotes\n2. rms-app#430\n", "WORK: build 429")
        expect(t.startsWith(`${RULES[0]}\n`)).toBe(true)
        expect(t).toContain("Work order:\n- 1. rms-app#429\n- 2. rms-app#430\n")
        expect(t).toContain("Tick: WORK: build 429")
        expect(t).not.toContain("notes")
    })
    it("omits empty sections and never exceeds the line cap", () => {
        expect(compactText("", "")).toBe(`${RULES.join("\n")}\n`)
        const many = Array.from({ length: 100 }, (_, i) => `${i}. rms-app#${i}`).join("\n")
        expect(compactText(many, "x").split("\n").length - 1).toBeLessThanOrEqual(MAX_LINES)
    })
    it("states the rms-app rules", () => {
        const all = RULES.join("\n")
        for (const needle of ["auto-merge.off", "origin/alpha", "GH-<PR number>/yauj/v<k>", "can-start", "Jeremy"]) expect(all).toContain(needle)
    })
})

describe("shouldSyntaxCheck", () => {
    it("is true for .js and .mjs paths only", () => {
        expect(shouldSyntaxCheck("/a/b.mjs")).toBe(true)
        expect(shouldSyntaxCheck("/a/b.js")).toBe(true)
        expect(shouldSyntaxCheck("/a/b.ts")).toBe(false)
        expect(shouldSyntaxCheck(undefined)).toBe(false)
    })
})

describe("checked-in settings and agents", () => {
    const root = path.join(__dirname, "..", "..", "..", "..")
    const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8")
    it("settings.json registers the four hooks, each pointing at an existing script", () => {
        const s = JSON.parse(read(".claude/settings.json"))
        const cmds = Object.values(s.hooks).flatMap((e: any) => e.flatMap((x: any) => x.hooks.map((h: any) => h.command))) as string[]
        for (const name of ["hook-builder-grant", "hook-trim-output", "hook-compact-context", "hook-syntax-check"]) {
            const c = cmds.find((x) => x.includes(name))
            expect(c).toBeDefined()
            expect(fs.existsSync(path.join(root, "scripts", "dev", "hooks", `${name}.mjs`))).toBe(true)
        }
    })
    it("agents declare their model: builder sonnet, lookup and waiter haiku", () => {
        for (const [name, model] of [["builder", "sonnet"], ["lookup", "haiku"], ["waiter", "haiku"]]) {
            const md = read(`.claude/agents/${name}.md`)
            expect(md).toMatch(new RegExp(`^---\\nname: ${name}\\n[\\s\\S]*?\\nmodel: ${model}\\n[\\s\\S]*?---`))
        }
    })
})
