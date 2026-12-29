import * as fs from "fs"
import * as path from "path"

// Compiled to ts-output/__tests__/unit/workflows/, so the repo root is four levels up.
const WORKFLOWS = path.join(__dirname, "../../../../.github/workflows")

/** The text block of one job under `jobs:` (2-space-indented key to the next job key). No YAML dependency on purpose. */
function jobBlock(file: string, job: string): string {
    const text = fs.readFileSync(path.join(WORKFLOWS, file), "utf8")
    const jobs = text.slice(text.search(/^jobs:\s*$/m))
    const lines = jobs.split("\n").slice(1)
    const start = lines.findIndex((l) => l === `  ${job}:`)
    if (start < 0) throw new Error(`job ${job} not found in ${file}`)
    const rest = lines.slice(start + 1)
    const next = rest.findIndex((l) => /^  (\S[^:]*:\s*|#.*)$/.test(l))
    return rest.slice(0, next < 0 ? undefined : next).join("\n")
}

/** The job-level concurrency (group + cancel-in-progress), or null when the job has none. */
function concurrency(block: string): { group: string; cancel: string } | null {
    const m = /^    concurrency:\s*\n\s+group: (\S+)\s*\n\s+cancel-in-progress: (\S+)/m.exec(block)
    return m ? { group: m[1], cancel: m[2] } : null
}

describe("alpha-live concurrency group (GH-455)", () => {
    it.each([
        ["backend-cd.yml", "amplify-deploy"],
        ["backend-canary.yml", "run-canary"],
        ["frontend-ci.yml", "e2e"],
    ])("%s job %s is in alpha-live and never cancels in progress", (file, job) => {
        expect(concurrency(jobBlock(file, job))).toEqual({ group: "alpha-live", cancel: "false" })
    })

    it("the amplify-deploy job runs test:integ", () => {
        expect(jobBlock("backend-cd.yml", "amplify-deploy")).toContain("npm run test:integ")
    })

    it("backend-cd keeps its workflow-level AmplifyCD group, a different name from alpha-live", () => {
        const text = fs.readFileSync(path.join(WORKFLOWS, "backend-cd.yml"), "utf8")
        expect(text).toMatch(/^concurrency: AmplifyCD\s*$/m)
    })

    it("e2e needs build-and-test and runs the e2e tests", () => {
        const e2e = jobBlock("frontend-ci.yml", "e2e")
        expect(e2e).toMatch(/^ {4}needs: build-and-test\s*$/m)
        expect(e2e).toContain("npm run test:e2e")
    })

    it("build-and-test is not in alpha-live and no longer runs the e2e tests", () => {
        const b = jobBlock("frontend-ci.yml", "build-and-test")
        expect(concurrency(b)).toBeNull()
        expect(b).not.toContain("alpha-live")
        expect(b).not.toContain("test:e2e")
    })
})
