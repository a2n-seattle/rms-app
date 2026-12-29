import * as fs from "fs"
import * as path from "path"

const root = path.join(__dirname, "..", "..", "..", "..")
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8")
const skill = read(".claude/skills/dev-loop/SKILL.md")

describe("dev-loop skill keeps the steps the manager audit looks for", () => {
    it("runs its own tick first and the governor's can-start and done", () => {
        expect(skill).toContain("node scripts/dev/tick.mjs")
        expect(skill.indexOf("Tick first")).toBeLessThan(skill.indexOf("Only approved work"))
        expect(skill).toContain("governor.mjs can-start <N>")
        expect(skill).toContain("governor.mjs done <N>")
    })
    it("reads the shared grants file, the inbox and checks stale tasks", () => {
        expect(skill).toContain("~/.claude/dev-grants.json")
        expect(skill).toContain("~/.claude/manager-inbox/")
        expect(skill).toMatch(/stale/i)
    })
    it("states one PR per issue, the post-merge marker and the epic rule", () => {
        expect(skill).toContain("One PR per issue")
        expect(skill).toContain("scripts/dev/one-pr.mjs")
        expect(skill).toContain("`post-merge:v1`")
        expect(skill).toContain("fast-forwards the main clone")
        expect(skill).toContain("issue-ship:v1")
    })
    it("never tells the manager to ScheduleWakeup after a WAITING or DENIED verdict", () => {
        const bad = skill.split("\n").filter((l) => /ScheduleWakeup/.test(l) && /DENIED/.test(l) && !/\b(no|never|not)\b[^.\n]{0,24}ScheduleWakeup/i.test(l))
        expect(bad).toEqual([])
    })
    it("stays slim and points at the reference doc, which exists", () => {
        expect(skill.split("\n").length).toBeLessThanOrEqual(40)
        expect(skill).toContain("docs/dev-loop-reference.md")
        expect(read("docs/dev-loop-reference.md")).toContain("## One PR per issue")
    })
    it("every script the skill names exists", () => {
        for (const m of skill.matchAll(/scripts\/dev\/([a-z-]+\.mjs)/g)) expect(fs.existsSync(path.join(root, "scripts", "dev", m[1]))).toBe(true)
    })
})
