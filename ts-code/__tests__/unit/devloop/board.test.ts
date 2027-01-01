import { execFileSync } from "child_process"
import * as path from "path"
import {
    ENTRY, HEAD, HEAD_ROOTS, applyHead, assertInList, behindCount, behindLine, buildVendor, computeGraph, diffList, extractRefs,
    joinPath, matterVersionOk, pathToUrl, pinMismatches, sha256, urlToPath, vendorFileFor,
} from "../../../__dev__/devloop/board"

const files: Record<string, string> = {
    "public/dev/index.html": '<head>{{head}}<link rel="stylesheet" href="/dev/dev.css"></head>{{header}}<script src="/assets/chat-render.js"></script><script src="/vendor/matter-js/matter.min.js"></script><script type="module" src="/dev/dev.js"></script>',
    "public/dev/dev.css": "body{}",
    "public/dev/dev.js": "import '../assets/scroll-fade-auto.js';\nimport { a } from './a.js';\nimport { b } from '/shared/b.js'; // import('/shared/never.js') in a comment\n/** @type {import('../assets/types.js').T} */\nconst x = 'https://example.com/y.js'",
    "public/dev/a.js": "export { c } from './c.js'\nexport * from \"./d.js\"",
    "public/dev/c.js": "",
    "public/dev/d.js": "const m = import('/shared/lazy.js')",
    "public/assets/scroll-fade-auto.js": 'import { x } from "./chat-ui.js";',
    "public/assets/chat-ui.js": "",
    "public/assets/chat-render.js": "import('/shared/markdown.js')",
    "public/assets/style.css": "@import '/assets/extra.css';",
    "public/assets/extra.css": "",
    "shared/b.js": "",
    "shared/lazy.js": "",
    "shared/markdown.js": "",
    "node_modules/matter-js/build/matter.min.js": "/*! matter-js 0.20.0 */ import 'not-followed'",
}
const read = (f: string): string => {
    if (!(f in files)) throw new Error(`no file ${f}`)
    return files[f]
}

describe("paths", () => {
    it("maps Life's URLs to source paths and back", () => {
        expect(urlToPath("/assets/chat-ui.js")).toBe("public/assets/chat-ui.js")
        expect(urlToPath("/shared/x.js?v=1")).toBe("shared/x.js")
        expect(urlToPath("/vendor/matter-js/matter.min.js")).toBe("node_modules/matter-js/build/matter.min.js")
        expect(() => urlToPath("/vendor/leaflet/x.js")).toThrow("unknown vendor url")
        expect(() => urlToPath("x.js")).toThrow("not an absolute url")
        expect(pathToUrl("public/dev/dev.js")).toBe("/dev/dev.js")
        expect(pathToUrl("shared/a.js")).toBe("/shared/a.js")
        expect(pathToUrl("node_modules/matter-js/build/matter.min.js")).toBe("/vendor/matter-js/matter.min.js")
        expect(pathToUrl("other/a.js")).toBeNull()
    })

    it("resolves relative paths and refuses to leave the repo", () => {
        expect(joinPath("public/dev", "../assets/a.js")).toBe("public/assets/a.js")
        expect(joinPath("public/dev", "./a.js")).toBe("public/dev/a.js")
        expect(() => joinPath("public", "../../x")).toThrow("leaves the repo")
        expect(() => urlToPath("/../../etc/passwd")).toThrow("leaves the repo")
    })

    it("serves only listed files", () => {
        const list = Object.keys(files)
        expect(vendorFileFor("/", list)).toBe(ENTRY)
        expect(vendorFileFor("/dev/dev.js", list)).toBe("public/dev/dev.js")
        expect(vendorFileFor("/vendor/matter-js/matter.min.js", list)).toBe("node_modules/matter-js/build/matter.min.js")
        expect(vendorFileFor("/dev/secret.js", list)).toBeNull()
        expect(vendorFileFor("/vendor/x/y.js", list)).toBeNull()
    })
})

describe("extractRefs", () => {
    it("finds static, dynamic and re-export imports, skips comments, urls in strings and external urls", () => {
        expect(extractRefs("public/dev/dev.js", files["public/dev/dev.js"]).sort()).toEqual(["public/assets/scroll-fade-auto.js", "public/dev/a.js", "shared/b.js"])
        expect(extractRefs("public/dev/a.js", files["public/dev/a.js"]).sort()).toEqual(["public/dev/c.js", "public/dev/d.js"])
        expect(extractRefs("public/dev/d.js", files["public/dev/d.js"])).toEqual(["shared/lazy.js"])
        expect(extractRefs("x.js", "import 'https://cdn.example/x.js'")).toEqual([])
    })

    it("reads html script src and stylesheet href, and css @import", () => {
        expect(extractRefs(ENTRY, files[ENTRY]).sort()).toEqual(["node_modules/matter-js/build/matter.min.js", "public/assets/chat-render.js", "public/dev/dev.css", "public/dev/dev.js"])
        expect(extractRefs("public/assets/style.css", files["public/assets/style.css"])).toEqual(["public/assets/extra.css"])
        expect(extractRefs("p/i.html", '<link href="/a.css" rel="stylesheet">')).toEqual(["public/a.css"])
    })

    it("does not scan the matter-js bundle", () => {
        expect(extractRefs("node_modules/matter-js/build/matter.min.js", files["node_modules/matter-js/build/matter.min.js"])).toEqual([])
    })
})

describe("computeGraph and diffList", () => {
    it("follows every import from the page and the head stylesheet, sorted", () => {
        expect(computeGraph(read)).toEqual([
            "node_modules/matter-js/build/matter.min.js", "public/assets/chat-render.js", "public/assets/chat-ui.js", "public/assets/extra.css",
            "public/assets/scroll-fade-auto.js", "public/assets/style.css", "public/dev/a.js", "public/dev/c.js", "public/dev/d.js",
            "public/dev/dev.css", "public/dev/dev.js", "public/dev/index.html", "shared/b.js", "shared/lazy.js", "shared/markdown.js",
        ])
        expect(HEAD_ROOTS).toContain("public/assets/style.css")
    })

    it("reports a new import as missing and a dropped one as extra", () => {
        const graph = computeGraph(read)
        const list = graph.filter((f) => f !== "shared/lazy.js").concat("shared/old.js")
        expect(diffList(graph, list)).toEqual({ missing: ["shared/lazy.js"], extra: ["shared/old.js"] })
        expect(diffList(graph, graph)).toEqual({ missing: [], extra: [] })
    })

    it("fails loudly when an import cannot be read", () => {
        expect(() => computeGraph((f) => (f === "public/dev/dev.js" ? "import './gone.js'" : read(f)), ["public/dev/dev.js"])).toThrow("no file public/dev/gone.js")
    })
})

describe("assertInList", () => {
    it("refuses a file outside the list, an absolute path and a `..` path", () => {
        expect(() => assertInList(["public/dev/dev.js"], ["public/dev/dev.js"])).not.toThrow()
        expect(() => assertInList(["public/dev/evil.js"], ["public/dev/dev.js"])).toThrow("not in dev-site/board-files.json")
        expect(() => assertInList(["/etc/passwd"], ["/etc/passwd"])).toThrow("refusing path")
        expect(() => assertInList(["../x"], ["../x"])).toThrow("refusing path")
    })
})

describe("applyHead", () => {
    it("replaces {{head}} with the head and drops {{header}}", () => {
        const out = applyHead("<head><title>t</title>{{head}}</head><body>{{header}}<main></main>")
        expect(out).toBe(`<head><title>t</title>${HEAD}</head><body><main></main>`)
        expect(out).not.toContain("{{")
        expect(HEAD).toContain('href="/assets/style.css"')
    })

    it("treats `$` in the head literally", () => {
        expect(applyHead("{{head}}{{head}}")).toBe(HEAD + HEAD)
    })
})

describe("buildVendor and the pin", () => {
    const list = computeGraph(read)
    const built = buildVendor(list, read, "abc123")

    it("writes the head into the page only, and records repo, commit, files and hashes", () => {
        expect(built.files[ENTRY]).toContain(HEAD)
        expect(built.files[ENTRY]).not.toContain("{{")
        expect(built.files["shared/b.js"]).toBe("")
        expect(built.pin.repo).toBe("jyau-life")
        expect(built.pin.commit).toBe("abc123")
        expect(built.pin.files).toEqual([...list].sort())
        expect(built.pin.hashes[ENTRY]).toBe(sha256(built.files[ENTRY]))
        expect(built.pin.hashes["shared/b.js"]).toBe(sha256(""))
    })

    it("flags a hand-edited file and a missing file, nothing else", () => {
        const disk = (edits: Record<string, string | null>) => (f: string) => (f in edits ? edits[f] : built.files[f])
        expect(pinMismatches(built.pin, disk({}))).toEqual([])
        expect(pinMismatches(built.pin, disk({ "shared/b.js": "// edited" }))).toEqual(["shared/b.js"])
        expect(pinMismatches(built.pin, disk({ "public/dev/dev.js": null }))).toEqual(["public/dev/dev.js"])
    })

    it("refuses a list entry that escapes the vendor directory", () => {
        expect(() => buildVendor(["../evil.js"], () => "", "abc")).toThrow("refusing path")
    })
})

describe("matterVersionOk", () => {
    const lock = { packages: { "node_modules/matter-js": { version: "0.20.0" } } }
    it("accepts a matching banner and rejects a mismatch or a missing lock entry", () => {
        expect(matterVersionOk(lock, "/*!\n * matter-js 0.20.0 by @liabru")).toEqual({ ok: true, lock: "0.20.0", file: "0.20.0" })
        expect(matterVersionOk(lock, "/*! matter-js 0.19.0 */")).toEqual({ ok: false, lock: "0.20.0", file: "0.19.0" })
        expect(matterVersionOk({}, "/*! matter-js 0.20.0 */").ok).toBe(false)
        expect(matterVersionOk(lock, "no banner").file).toBeNull()
    })
})

describe("behindCount", () => {
    const pin = { repo: "jyau-life", commit: "a".repeat(40), files: [] as string[], hashes: {} }
    it("counts commits touching the listed files since the pin with one rev-list", () => {
        const calls: string[][] = []
        const git = (args: string[]) => {
            calls.push(args)
            return args[0] === "rev-parse" ? `${"b".repeat(40)}\n` : "3\n"
        }
        expect(behindCount(pin, ["x.js", "y.js"], git)).toEqual({ count: 3, head: "b".repeat(40) })
        expect(calls).toEqual([["rev-parse", "origin/master"], ["rev-list", "--count", `${"a".repeat(40)}..${"b".repeat(40)}`, "--", "x.js", "y.js"]])
    })

    it("treats an unreadable count as 0 and words the line", () => {
        expect(behindCount(pin, [], (a) => (a[0] === "rev-parse" ? "h" : "oops")).count).toBe(0)
        expect(behindLine(null, null)).toContain("nothing vendored")
        expect(behindLine(pin, { count: 0, head: "h" })).toBe("dev board: up to date with jyau-life (aaaaaaaa)")
        expect(behindLine(pin, { count: 1, head: "b".repeat(40) })).toBe("dev board: 1 jyau-life commit touch the board files since aaaaaaaa (head bbbbbbbb)")
        expect(behindLine(pin, { count: 2, head: "b".repeat(40) })).toContain("2 jyau-life commits")
    })
})

describe("sync-board.mjs arguments", () => {
    const script = path.join(process.cwd(), "scripts", "dev", "sync-board.mjs")
    const run = (...args: string[]) => {
        try {
            execFileSync("node", [script, ...args], { encoding: "utf8", stdio: "pipe", env: { ...process.env, JYAU_LIFE_CLONE: "/nonexistent-clone" } })
            return { code: 0, err: "" }
        } catch (e: any) {
            return { code: e.status, err: String(e.stderr) }
        }
    }

    it("refuses --pr without --confirmed-by-jeremy before touching git or gh", () => {
        const r = run("--pr")
        expect(r.code).toBe(2)
        expect(r.err).toContain("--pr is refused without --confirmed-by-jeremy")
    })

    it("refuses unknown arguments and a --ref with no value", () => {
        expect(run("--nope").err).toContain("unknown argument --nope")
        expect(run("--ref").err).toContain("--ref needs a value")
    })

    it("with the flag it gets past the check (and then fails on the missing clone, not on the flag)", () => {
        const r = run("--pr", "--confirmed-by-jeremy")
        expect(r.err).not.toContain("refused without")
    })
})
