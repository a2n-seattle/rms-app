// The Dev board vendored from jyau-life (issue GH-471, part 2 of epic #468). Pure rules: the import graph, the head template, the pin, the hash check, the behind count.
// scripts/dev/sync-board.mjs and board-behind.mjs do the file and git work; every git or file read is injected so tests use fakes.
import { createHash } from "crypto"

export const PIN_REPO = "jyau-life"
/** Where the vendored files live (relative to the repo root) and the pin that records them. */
export const VENDOR_DIR = "dev-site/vendor/board"
export const PIN_FILE = "dev-site/vendor/board.pin.json"
export const LIST_FILE = "dev-site/board-files.json"
/** The page the graph starts from. */
export const ENTRY = "public/dev/index.html"
/** Life's `{{head}}` partial links this stylesheet; the page needs it though no import names it. */
export const HEAD_ROOTS = ["public/assets/style.css"]
/** The `{{head}}` replacement: Life's partial minus the manifest, icons and theme meta (those need Life's routes). */
export const HEAD = '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="/assets/style.css">'

export const sha256 = (s: string | Buffer): string => createHash("sha256").update(s).digest("hex")

const dirname = (p: string): string => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "")
/** posix join with `.` and `..` resolved; throws if the result leaves the root. */
export function joinPath(base: string, rel: string): string {
    const out: string[] = []
    for (const seg of `${base}/${rel}`.split("/")) {
        if (seg === "" || seg === ".") continue
        if (seg === "..") {
            if (!out.length) throw new Error(`path leaves the repo: ${base}/${rel}`)
            out.pop()
        } else out.push(seg)
    }
    return out.join("/")
}

/** Life serves public/ at /, shared/ at /shared and the matter-js build at /vendor/matter-js. */
export function urlToPath(url: string): string {
    const clean = url.split(/[?#]/)[0]
    if (!clean.startsWith("/")) throw new Error(`not an absolute url: ${url}`)
    if (clean.startsWith("/shared/")) return joinPath("", clean.slice(1))
    if (clean.startsWith("/vendor/matter-js/")) return joinPath("node_modules/matter-js/build", clean.slice("/vendor/matter-js/".length))
    if (clean.startsWith("/vendor/")) throw new Error(`unknown vendor url: ${url}`)
    return joinPath("public", clean.slice(1))
}

/** The URL path a vendored file is served at (the inverse of urlToPath); null for a file with no URL. */
export function pathToUrl(file: string): string | null {
    if (file.startsWith("public/")) return `/${file.slice("public/".length)}`
    if (file.startsWith("shared/")) return `/${file}`
    if (file.startsWith("node_modules/matter-js/build/")) return `/vendor/matter-js/${file.slice("node_modules/matter-js/build/".length)}`
    return null
}

/** What a vendored URL path maps to under VENDOR_DIR: the file a request for it should get, or null. */
export function vendorFileFor(urlPath: string, files: string[]): string | null {
    let file: string
    try {
        file = urlPath === "/" ? ENTRY : urlToPath(urlPath)
    } catch {
        return null
    }
    return files.includes(file) ? file : null
}

const stripComments = (src: string): string =>
    src
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .map((l) => l.replace(/(^|[\s;,)])\/\/.*$/, "$1"))
        .join("\n")

/** The files a source names: static and dynamic imports, `export from`, HTML script src and stylesheet href, CSS @import. Comments (JSDoc `import('x')` types) are ignored. */
export function extractRefs(file: string, src: string): string[] {
    const refs = new Set<string>()
    const resolve = (spec: string): void => {
        if (/^(https?:|data:|\/\/)/.test(spec)) return
        refs.add(spec.startsWith("/") ? urlToPath(spec) : joinPath(dirname(file), spec))
    }
    if (/\.html$/.test(file)) {
        for (const m of src.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) resolve(m[1])
        for (const m of src.matchAll(/<link[^>]*\srel="stylesheet"[^>]*\shref="([^"]+)"/g)) resolve(m[1])
        for (const m of src.matchAll(/<link[^>]*\shref="([^"]+)"[^>]*\srel="stylesheet"/g)) resolve(m[1])
    } else if (/\.css$/.test(file)) {
        for (const m of src.matchAll(/@import\s+(?:url\()?["']([^"']+)["']/g)) resolve(m[1])
    } else if (/\.m?js$/.test(file)) {
        if (/matter(\.min)?\.js$/.test(file)) return []
        const code = stripComments(src)
        for (const m of code.matchAll(/\bimport\s*(?:[\w*{}\s,$]+?\s*from\s*)?["']([^"']+)["']/g)) resolve(m[1])
        for (const m of code.matchAll(/\bexport\s*(?:\*|\{[^}]*\})\s*from\s*["']([^"']+)["']/g)) resolve(m[1])
        for (const m of code.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) resolve(m[1])
    }
    return [...refs]
}

/** Follows the imports from `roots` (and HEAD_ROOTS); `read` returns a file's text or throws. Sorted, so it compares to board-files.json. */
export function computeGraph(read: (file: string) => string, roots: string[] = [ENTRY, ...HEAD_ROOTS]): string[] {
    const seen = new Set<string>()
    const todo = [...roots]
    while (todo.length) {
        const f = todo.shift() as string
        if (seen.has(f)) continue
        seen.add(f)
        for (const r of extractRefs(f, read(f))) if (!seen.has(r)) todo.push(r)
    }
    return [...seen].sort()
}

export interface Diff {
    missing: string[]
    extra: string[]
}
/** Files the graph needs that the list lacks (`missing`), and listed files the graph no longer reaches (`extra`). */
export const diffList = (graph: string[], list: string[]): Diff => ({
    missing: graph.filter((f) => !list.includes(f)).sort(),
    extra: list.filter((f) => !graph.includes(f)).sort(),
})

/** Throws unless every file is listed and has no `..`; the sync writes nothing outside the list. */
export function assertInList(files: string[], list: string[]): void {
    for (const f of files) {
        if (f.split("/").includes("..") || f.startsWith("/")) throw new Error(`refusing path ${f}`)
        if (!list.includes(f)) throw new Error(`refusing ${f}: not in ${LIST_FILE}`)
    }
}

/** Life's page template tokens: `{{head}}` becomes HEAD, `{{header}}` (Life's app header, needs a login) is dropped. */
export const applyHead = (html: string): string => html.replace(/\{\{head\}\}/g, () => HEAD).replace(/\{\{header\}\}/g, "")

export interface Pin {
    repo: string
    commit: string
    files: string[]
    hashes: Record<string, string>
}

/** The files to write (under VENDOR_DIR) and the pin; `read` returns the source at the commit. Fails on any file outside the list. */
export function buildVendor(list: string[], read: (file: string) => string, commit: string): { files: Record<string, string>; pin: Pin } {
    assertInList(list, list)
    const files: Record<string, string> = {}
    const hashes: Record<string, string> = {}
    for (const f of [...list].sort()) {
        const src = read(f)
        files[f] = f === ENTRY ? applyHead(src) : src
        hashes[f] = sha256(files[f])
    }
    return { files, pin: { repo: PIN_REPO, commit, files: Object.keys(files), hashes } }
}

/** Files whose hash differs from the pin, plus pinned files that are missing (`null` read). */
export function pinMismatches(pin: Pin, read: (file: string) => string | null): string[] {
    const bad: string[] = []
    for (const f of pin.files) {
        const src = read(f)
        if (src === null || sha256(src) !== pin.hashes[f]) bad.push(f)
    }
    return bad
}

/** matter-js is not in git: its version in the clone's package-lock at the commit must match the built file's banner. */
export function matterVersionOk(lock: unknown, minSrc: string): { ok: boolean; lock: string | null; file: string | null } {
    const lockV = (lock as any)?.packages?.["node_modules/matter-js"]?.version ?? null
    const fileV = /matter-js (\d+\.\d+\.\d+)/.exec(minSrc.slice(0, 200))?.[1] ?? null
    return { ok: !!lockV && lockV === fileV, lock: lockV, file: fileV }
}

export type Git = (args: string[]) => string
/** Commits on jyau-life's `ref` touching the listed files since the pin (git rev-list, one call). */
export function behindCount(pin: Pin, list: string[], git: Git, ref = "origin/master"): { count: number; head: string } {
    const head = git(["rev-parse", ref]).trim()
    const n = Number(git(["rev-list", "--count", `${pin.commit}..${head}`, "--", ...list]).trim())
    return { count: Number.isFinite(n) ? n : 0, head }
}

export const behindLine = (pin: Pin | null, r: { count: number; head: string } | null): string =>
    !pin || !r
        ? "dev board: nothing vendored yet (run scripts/dev/sync-board.mjs)"
        : r.count === 0
          ? `dev board: up to date with jyau-life (${pin.commit.slice(0, 8)})`
          : `dev board: ${r.count} jyau-life commit${r.count === 1 ? "" : "s"} touch the board files since ${pin.commit.slice(0, 8)} (head ${r.head.slice(0, 8)})`
