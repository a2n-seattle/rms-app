import * as fs from "fs"
import * as os from "os"
import * as path from "path"
import { AddressInfo } from "net"
import { LIST_FILE, PIN_FILE, VENDOR_DIR, computeGraph, diffList, pinMismatches, sha256 } from "../../../__dev__/devloop/board"
import { normalizeStatus } from "../../../__dev__/devloop/statusRecord"

const root = process.cwd()
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(root, f), "utf8"))
const pin = readJson(PIN_FILE)
const list: string[] = readJson(LIST_FILE)
const vendored = (f: string): string => fs.readFileSync(path.join(root, VENDOR_DIR, f), "utf8")

describe("the vendored board matches its pin", () => {
    it("every vendored file hashes to the pin, so a hand edit fails here (re-run scripts/dev/sync-board.mjs instead)", () => {
        const bad = pinMismatches(pin, (f) => {
            try {
                return vendored(f)
            } catch {
                return null
            }
        })
        expect(bad).toEqual([])
    })

    it("the pin lists exactly the files of board-files.json, from a full commit of jyau-life", () => {
        expect(pin.repo).toBe("jyau-life")
        expect(pin.commit).toMatch(/^[0-9a-f]{40}$/)
        expect([...pin.files].sort()).toEqual([...list].sort())
        expect(Object.keys(pin.hashes).sort()).toEqual([...list].sort())
    })

    it("nothing else is vendored", () => {
        const found: string[] = []
        const walk = (d: string): void => {
            for (const e of fs.readdirSync(path.join(root, VENDOR_DIR, d), { withFileTypes: true })) {
                const rel = d ? `${d}/${e.name}` : e.name
                if (e.isDirectory()) walk(rel)
                else found.push(rel)
            }
        }
        walk("")
        expect(found.sort()).toEqual([...list].sort())
    })

    it("the import graph of the vendored page is exactly the list (a vendored file imports nothing unlisted)", () => {
        expect(diffList(computeGraph((f) => vendored(f)), list)).toEqual({ missing: [], extra: [] })
    })

    it("the page has the head, no template tokens left, and the pin hash is the file's", () => {
        const html = vendored("public/dev/index.html")
        expect(html).toContain('<link rel="stylesheet" href="/assets/style.css">')
        expect(html).not.toContain("{{")
        expect(pin.hashes["public/dev/index.html"]).toBe(sha256(html))
    })
})

// board.js is an ES module of pure exports; evaluate it here without a bundler by turning `export` into a returned object.
function loadBoard(): Record<string, any> {
    const src = vendored("public/dev/board.js")
    const names = [...src.matchAll(/^export (?:const|function|let)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1])
    return new Function(`${src.replace(/^export /gm, "")}\nreturn { ${names.join(", ")} }`)()
}

describe("contract: the status record of part 1 feeds the vendored board.js", () => {
    const board = loadBoard()
    const NOW = Date.UTC(2026, 11, 30, 18, 0, 0)
    const record = normalizeStatus(
        {
            at: NOW, repo: "rms-app", mode: "full",
            issues: [
                { number: 471, title: "Vendor the board", stage: "building", flags: [] },
                { number: 472, title: "Waiting", stage: "approved", flags: [] },
                { number: 473, title: "Stuck", stage: "plan", flags: ["needs-human"] },
                { number: 474, title: "Shipped", stage: "shipped", flags: [], url: "https://github.com/a2n-seattle/rms-app/issues/474" },
            ],
            prs: [{ number: 476, issue: 471, state: "open", url: "https://github.com/a2n-seattle/rms-app/pull/476" }],
        },
        NOW,
    )!

    it("exports the functions dev.js imports", () => {
        for (const n of ["chambersFor", "groupBoard", "boardStats", "tubeLayout", "funnelGeometry", "ballState", "statusText", "hopperState", "orderRepos"]) expect(typeof board[n]).toBe("function")
        expect(board.BALL).toBe(40)
    })

    it("chambersFor gives the full stage chambers and drops `pr` for poc", () => {
        const full = board.chambersFor("full").map((c: any) => c.id)
        expect(full).toContain("pr")
        expect(board.chambersFor("poc").map((c: any) => c.id)).toEqual(full.filter((id: string) => id !== "pr"))
    })

    it("groupBoard puts each fixture issue in the chamber of its stage, ranks the approved list and counts the queue", () => {
        const g = board.groupBoard(record)
        const numbers = (id: string): number[] => g.chambers[id].map((b: any) => b.number)
        expect(numbers("building")).toEqual([471])
        expect(numbers("approved")).toEqual([472])
        expect(g.chambers.approved[0].rank).toBe(1)
        expect(numbers("plan")).toEqual([473])
        expect(g.chambers.plan[0].flags).toEqual(["needs-human"])
        expect(numbers("shipped")).toEqual([474])
        expect(g.queued).toBe(1)
        expect(board.boardStats(record, NOW).counts).toMatchObject({ building: 1, approved: 1, plan: 1, shipped: 1, pr: 0 })
    })

    it("sizes: tubeLayout and funnelGeometry return finite numbers for the fixture's width and count", () => {
        const tube = board.tubeLayout(4, 360)
        const funnel = board.funnelGeometry(360, 4)
        const nums = (o: unknown): number[] => (typeof o === "number" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(nums) : [])
        expect(nums(tube).length).toBeGreaterThan(0)
        expect(nums(tube).every(Number.isFinite)).toBe(true)
        expect(nums(funnel).length).toBeGreaterThan(0)
        expect(nums(funnel).every(Number.isFinite)).toBe(true)
    })

    it("reviewUrl keeps a github.com link and drops anything else; ordering helpers keep their shape", () => {
        expect(board.reviewUrl({ pr: { url: "https://github.com/a2n-seattle/rms-app/pull/476" } })).toBe("https://github.com/a2n-seattle/rms-app/pull/476")
        expect(board.reviewUrl({ pr: { url: "https://evil.example/x" } })).toBeNull()
        expect(board.orderRepos(["b", "a"], ["m", "a"])).toEqual(["m", "a", "b"])
        expect(board.moveItem([1, 2, 3], 0, 2)).toEqual([2, 3, 1])
    })
})

describe("dev site serves the vendored board", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const site = require(path.join(root, "dev-site", "server.js"))
    let server: any
    let base: string
    let dir: string
    const boot = async (vendorDir: string) => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "rms-dev-board-"))
        server = site.start({ port: 0, token: "t".repeat(40), file: path.join(dir, "s.json"), normalize: normalizeStatus, vendorDir })
        await new Promise((r) => server.once("listening", r))
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    }
    afterEach(async () => {
        await new Promise((r) => server.close(r))
        fs.rmSync(dir, { recursive: true, force: true })
    })

    it("serves the board page at / and its assets at the URLs the page uses", async () => {
        await boot(path.join(root, VENDOR_DIR))
        const page = await fetch(`${base}/`)
        expect(page.status).toBe(200)
        expect(await page.text()).toBe(vendored("public/dev/index.html"))
        const cases: [string, string][] = [
            ["/dev/dev.js", "public/dev/dev.js"], ["/dev/dev.css", "public/dev/dev.css"], ["/assets/chat-render.js", "public/assets/chat-render.js"],
            ["/shared/action-items.js", "shared/action-items.js"], ["/vendor/matter-js/matter.min.js", "node_modules/matter-js/build/matter.min.js"],
        ]
        for (const [url, file] of cases) {
            const r = await fetch(`${base}${url}`)
            expect(r.status).toBe(200)
            expect(await r.text()).toBe(vendored(file))
        }
        expect((await fetch(`${base}/dev/nope.js`)).status).toBe(404)
        expect((await fetch(`${base}/api/dev/status`)).status).toBe(404)
    })

    it("falls back to the placeholder JSON page when nothing is vendored", async () => {
        await boot(path.join(os.tmpdir(), "rms-no-such-vendor-dir"))
        const r = await fetch(`${base}/`)
        expect(r.status).toBe(200)
        expect(await r.text()).toContain("rms-app dev status")
        expect((await fetch(`${base}/dev/dev.js`)).status).toBe(404)
    })
})

describe("dev site rate limit", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const site = require(path.join(root, "dev-site", "server.js"))
    it("answers 429 once a client passes the limit", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rms-dev-rl-"))
        const server = site.start({ port: 0, token: "t".repeat(40), file: path.join(dir, "s.json"), normalize: normalizeStatus, vendorDir: path.join(dir, "none"), limit: 2 })
        await new Promise((r) => server.once("listening", r))
        const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
        try {
            const codes = [(await fetch(`${base}/api/dev/status`)).status, (await fetch(`${base}/api/dev/status`)).status, (await fetch(`${base}/api/dev/status`)).status]
            expect(codes).toEqual([404, 404, 429])
        } finally {
            await new Promise((r) => server.close(r))
            fs.rmSync(dir, { recursive: true, force: true })
        }
    })
})
