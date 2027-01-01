import * as fs from "fs"
import * as os from "os"
import * as path from "path"
import { AddressInfo } from "net"
import { normalizeStatus } from "../../../__dev__/devloop/statusRecord"

// dev-site/server.js is plain CommonJS at the repo root; jest runs from the repo root.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const site = require(path.join(process.cwd(), "dev-site", "server.js"))

const TOKEN = "t".repeat(40)
let dir: string
let server: any
let base: string
let file: string

beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "rms-dev-site-"))
    file = path.join(dir, "rms-dev-status.json")
    server = site.start({ port: 0, token: TOKEN, file, normalize: normalizeStatus, vendorDir: path.join(dir, "no-vendor") })
    await new Promise((r) => server.once("listening", r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => {
    await new Promise((r) => server.close(r))
    fs.rmSync(dir, { recursive: true, force: true })
})

const put = (body: unknown, auth?: string) =>
    fetch(`${base}/api/dev/status`, { method: "PUT", headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) }, body: typeof body === "string" ? body : JSON.stringify(body) })

describe("dev site server", () => {
    it("binds to 127.0.0.1 only", () => {
        expect((server.address() as AddressInfo).address).toBe("127.0.0.1")
        expect(site.HOST).toBe("127.0.0.1")
        expect(site.DEFAULT_PORT).toBe(2468)
    })

    it("answers 401 with no token and with a wrong token, and stores nothing", async () => {
        expect((await put({ issues: [] })).status).toBe(401)
        expect((await put({ issues: [] }, "Bearer wrong")).status).toBe(401)
        expect((await put({ issues: [] }, `Basic ${TOKEN}`)).status).toBe(401)
        expect((await put({ issues: [] }, `Bearer ${TOKEN}x`)).status).toBe(401)
        expect(fs.existsSync(file)).toBe(false)
    })

    it("answers 401 before it parses a bad body", async () => {
        expect((await put("{not json", "Bearer nope")).status).toBe(401)
    })

    it("stores a normalized record with the good token, and GET returns it", async () => {
        const res = await put({ issues: [{ number: 5, title: "t".repeat(500), stage: "bogus", url: "https://evil.com" }], paused: true }, `Bearer ${TOKEN}`)
        expect(res.status).toBe(200)
        const stored = JSON.parse(fs.readFileSync(file, "utf8"))
        expect(stored.paused).toBe(true)
        expect(stored.issues[0]).toMatchObject({ number: 5, stage: "filed", url: null })
        expect(stored.issues[0].title).toHaveLength(120)
        const got = await fetch(`${base}/api/dev/status`)
        expect(got.status).toBe(200)
        expect(await got.json()).toEqual(stored)
    })

    it("GET answers 404 before anything was stored, and 400 for a bad body", async () => {
        expect((await fetch(`${base}/api/dev/status`)).status).toBe(404)
        expect((await put("{not json", `Bearer ${TOKEN}`)).status).toBe(400)
        expect((await put([1, 2], `Bearer ${TOKEN}`)).status).toBe(400)
        expect(fs.existsSync(file)).toBe(false)
    })

    it("GET / shows the record as escaped JSON", async () => {
        await put({ issues: [{ number: 5, title: "<script>x</script>" }] }, `Bearer ${TOKEN}`)
        const html = await (await fetch(`${base}/`)).text()
        expect(html).toContain("rms-app dev status")
        expect(html).toContain("&lt;script&gt;x&lt;/script&gt;")
        expect(html).not.toContain("<script>x")
    })
})

describe("loadToken", () => {
    it("creates a token file with mode 600 and reuses it", () => {
        const f = path.join(dir, "sub", "rms-dev-site.token")
        const t = site.loadToken(f)
        expect(t).toMatch(/^[0-9a-f]{64}$/)
        expect(fs.statSync(f).mode & 0o777).toBe(0o600)
        expect(site.loadToken(f)).toBe(t)
    })
    it("puts the token and the record under the claude dir", () => {
        expect(site.tokenFile("/x")).toBe("/x/rms-dev-site.token")
        expect(site.statusFile("/x")).toBe("/x/rms-dev-status.json")
    })
})
