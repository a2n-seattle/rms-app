import * as path from "path"
import { AddressInfo } from "net"
// eslint-disable-next-line @typescript-eslint/no-var-requires
const express = require("express")
// eslint-disable-next-line @typescript-eslint/no-var-requires
const routes = require(path.join(process.cwd(), "dev-site", "manager-routes.js"))

const TOKEN = "t".repeat(40)
let server: any
let base: string
const seen: unknown[] = []

const auth = (req: any, res: any, next: any) => (req.get("authorization") === `Bearer ${TOKEN}` ? next() : res.status(401).json({ error: "unauthorized" }))

beforeEach(async () => {
    seen.length = 0
    const app = express()
    routes.mount(app, { auth, control: { handle: async (b: unknown) => (seen.push(b), b && (b as any).op === "boom" ? Promise.reject(new Error("x")) : { status: 200, body: { ok: true, echo: (b as any).op } }) } })
    server = app.listen(0, "127.0.0.1")
    await new Promise((r) => server.once("listening", r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => { await new Promise((r) => server.close(r)) })

const post = (body: unknown, token?: string) =>
    fetch(`${base}/control/manager-chat`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })

describe("POST /control/manager-chat", () => {
    it("401 without or with a wrong token, and the control is never called", async () => {
        expect((await post({ op: "read" })).status).toBe(401)
        expect((await post({ op: "read" }, "wrong")).status).toBe(401)
        expect(seen).toEqual([])
    })
    it("passes the body to the control and returns its status and body", async () => {
        const r = await post({ op: "read" }, TOKEN)
        expect(r.status).toBe(200)
        expect(await r.json()).toEqual({ ok: true, echo: "read" })
        expect(seen).toEqual([{ op: "read" }])
    })
    it("500 with a plain message when the control throws", async () => {
        const r = await post({ op: "boom" }, TOKEN)
        expect(r.status).toBe(500)
        expect(await r.json()).toEqual({ ok: false, message: "The manager control failed." })
    })
    it("429 beyond 5 requests in a second", async () => {
        const codes: number[] = []
        for (let i = 0; i < 7; i++) codes.push((await post({ op: "read" }, TOKEN)).status)
        expect(codes.slice(0, 5)).toEqual([200, 200, 200, 200, 200])
        expect(codes.slice(5)).toEqual([429, 429])
    })
})
