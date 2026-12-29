/**
 * Pure checks behind `scripts/qa/run.mjs` (GH-420): ported from jyau-life's scripts/qa and re-aimed at this repo's
 * layout (ts-code/ + amplify/ + web/). No I/O here -- the runner reads files and calls these -- so each rule is
 * unit-tested with a small fixture.
 */
export type Severity = "high" | "medium" | "low" | "info"
export interface Finding { sev: Severity, rule: string, where: string, msg: string }
export const finding = (sev: Severity, rule: string, where: string, msg: string): Finding => ({ sev, rule, where, msg })

const lineOf = (text: string, idx: number): number => text.slice(0, idx).split("\n").length

/** AddItem -> add-item (the naming used by amplify/functions/<name> and the API Gateway routes). */
export const kebab = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()

// ---- security ----
const SECRETS: [RegExp, string][] = [
    [/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, "private key"],
    [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/, "AWS key id"],
    [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/, "GitHub token"],
    [/\bsk-ant-[A-Za-z0-9_-]{20,}/, "Anthropic key"],
    [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, "Slack token"],
    [/\b(secret|token|password|api_?key)\w*\s*[:=]\s*['"][A-Za-z0-9+/_-]{32,}['"]/i, "long literal assigned to a secret-like name"],
]
export function secretFindings(file: string, text: string): Finding[] {
    if (/\.(png|jpg|svg|ico|gz|pdf|woff2?)$|package-lock\.json$/.test(file)) return []
    const out: Finding[] = []
    for (const [re, what] of SECRETS) {
        const m = re.exec(text)
        if (m && !/example|your-|xxxx|fake|placeholder/i.test(m[0])) out.push(finding("high", "secret", `${file}:${lineOf(text, m.index)}`, what))
    }
    return out
}

const RISKY: [RegExp, string][] = [
    [/\beval\(/, "eval()"],
    [/\bnew Function\(/, "new Function()"],
    [/dangerouslySetInnerHTML/, "dangerouslySetInnerHTML"],
    [/Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*/, "wildcard CORS"],
]
export function riskyFindings(file: string, text: string): Finding[] {
    // amplify/ is CDK code: `new Function(` there is the Lambda construct, not the JS constructor
    // this file's own regex literals above match themselves; exempt exactly this one file, not __dev__/
    if (file === "ts-code/__dev__/qa/rules.ts") return []
    if (/(^|\/)(__tests__|e2e)\//.test(file) || /\.test\.[tj]sx?$/.test(file) || /^amplify\//.test(file)) return []
    const out: Finding[] = []
    for (const [re, what] of RISKY) {
        const m = re.exec(text)
        if (m) out.push(finding("medium", "risky-pattern", `${file}:${lineOf(text, m.index)}`, what))
    }
    return out
}

/** The route names of amplify/api/resource.ts: `["add-item", functions.addItem],`. */
export const routesFromResource = (text: string): string[] =>
    [...text.matchAll(/\[\s*"([a-z0-9-]+)"\s*,\s*functions\./g)].map((m) => m[1])

// ---- tests ----
export function skipFindings(file: string, text: string): Finding[] {
    const out: Finding[] = []
    for (const m of text.matchAll(/\b(?:test|it|describe)\.only\(/g)) out.push(finding("high", "only", `${file}:${lineOf(text, m.index)}`, ".only silently drops the rest of the file"))
    for (const m of text.matchAll(/\b(?:test|it|describe)\.(?:skip|todo|fixme)\(|\bx(?:it|test|describe)\(/g)) {
        if (CREDENTIAL_GUARD.test(text.slice(text.lastIndexOf("\n", m.index) + 1, text.indexOf("\n", m.index) === -1 ? undefined : text.indexOf("\n", m.index)))) {
            out.push(finding("info", "credential-gated", `${file}:${lineOf(text, m.index)}`, "file-level credential guard"))
        } else out.push(finding("low", "skipped-test", `${file}:${lineOf(text, m.index)}`, "skipped test"))
    }
    return out
}

/** A top-level (column 0) `test.skip(<condition naming TEST_*>, "Missing ...")` credential guard, on one line. */
const CREDENTIAL_GUARD = /^test\.skip\(.*\bTEST_\w+.*,\s*["']Missing [^"']*["']\)\s*;?\s*$/

/** Collapse the per-file credential-gated infos into ONE info finding; everything else passes through. */
export function summarizeCredentialGates(findings: Finding[]): Finding[] {
    const gated = findings.filter((f) => f.rule === "credential-gated")
    const rest = findings.filter((f) => f.rule !== "credential-gated")
    if (!gated.length) return rest
    const n = new Set(gated.map((f) => f.where.split(":")[0])).size
    return [...rest, finding("info", "credential-gated", "web/e2e", `${n} specs are credential-gated and run only with RMS_TEST_USER_*`)]
}

/** ts-code/src/<dir>/X.ts that has no ts-code/__tests__/unit/<dir>/X.test.ts. */
export function untestedSources(files: string[]): Finding[] {
    const tests = new Set(files.filter((f) => /^ts-code\/__tests__\/unit\/.*\.test\.ts$/.test(f)))
    return files
        .filter((f) => /^ts-code\/src\/(api|db|handlers)\/.*\.ts$/.test(f) && !/\.d\.ts$|\/Schemas\.ts$/.test(f))   // Schemas.ts is interfaces only
        .filter((f) => !tests.has(f.replace("ts-code/src/", "ts-code/__tests__/unit/").replace(/\.ts$/, ".test.ts")))
        .map((f) => finding("medium", "untested", f, "no unit test file mirrors this source file"))
}

// ---- consistency ----
export interface Layout { files: string[], routes: string[] }
/** Every handlers/api/X.ts needs api/X.ts, amplify/functions/<kebab>/resource.ts and a route; build/ is never tracked. */
export function consistencyFindings({ files, routes }: Layout): Finding[] {
    const out: Finding[] = []
    const has = (f: string) => files.includes(f)
    const handlers = files.filter((f) => /^ts-code\/src\/handlers\/api\/[A-Za-z]+\.ts$/.test(f)).map((f) => f.split("/").pop()!.replace(".ts", "")).filter((n) => n !== "APIHelper")
    for (const h of handlers) {
        const k = kebab(h)
        if (!has(`ts-code/src/api/${h}.ts`)) out.push(finding("high", "handler-without-api", h, `handlers/api/${h}.ts has no api/${h}.ts`))
        if (!has(`amplify/functions/${k}/resource.ts`)) out.push(finding("high", "handler-without-function", h, `no amplify/functions/${k}/resource.ts`))
        if (!routes.includes(k)) out.push(finding("high", "handler-without-route", h, `no API Gateway route "${k}" in amplify/api/resource.ts`))
    }
    for (const r of routes) if (!handlers.some((h) => kebab(h) === r)) out.push(finding("medium", "route-without-handler", r, `route "${r}" has no handlers/api handler`))
    for (const f of files.filter((x) => /^amplify\/functions\/[^/]+\/build\//.test(x))) out.push(finding("high", "tracked-build-output", f, "generated build output must not be committed"))
    return out
}

// ---- docs ----
const PATH_LIKE = /^(ts-code|amplify|web|scripts|resources|\.github|\.claude|docs)\/[\w./@-]+$/
/** Backtick paths and `npm run X` in a doc that do not exist / are not scripts (an `npm run X` is fine if root or web/ has it). */
export function docFindings(doc: string, text: string, exists: (p: string) => boolean, scripts: string[], webScripts: string[] = []): Finding[] {
    const out: Finding[] = []
    const seen = new Set<string>()
    for (const m of text.matchAll(/`([^`\n]{2,120})`/g)) {
        const t = m[1].trim()
        if (seen.has(t) || !PATH_LIKE.test(t) || /[*<>{}]|\.\.\./.test(t)) continue
        // a path inside another repo (e.g. jyau-life's scripts/mac-manager) is not ours to check
        const lineStart = text.lastIndexOf("\n", m.index!) + 1
        if (/jyau-life/.test(text.slice(lineStart, text.indexOf("\n", m.index!) < 0 ? undefined : text.indexOf("\n", m.index!)))) continue
        seen.add(t)
        // generated outputs and gitignored files are documented but absent in a clean checkout
        if (!exists(t.replace(/\/$/, "")) && !/(^|\/)(build|node_modules|ts-output)(\/|$)/.test(t) && !/amplify_outputs/.test(t)) {
            out.push(finding("medium", "doc-path-missing", `${doc}:${lineOf(text, m.index!)}`, `documents \`${t}\`, which does not exist`))
        }
    }
    for (const m of text.matchAll(/npm run ([\w:-]+)/g)) {
        if (!scripts.includes(m[1]) && !webScripts.includes(m[1])) out.push(finding("medium", "doc-script-missing", `${doc}:${lineOf(text, m.index!)}`, `documents \`npm run ${m[1]}\`, which is in neither package.json nor web/package.json`))
    }
    return out
}

// ---- quality ----
/** Blocks of `min` identical (trimmed, non-trivial) lines appearing in two or more files. */
export function duplicateBlocks(files: Record<string, string>, min = 10): Finding[] {
    const trivial = /^(\}|\{|\)|\]|\}\)|\},|\);?|import .*|export \{.*|\/\/.*|\*.*|\/\*.*)?$/
    const seen = new Map<string, string>()
    const pairs = new Set<string>()
    for (const [name, text] of Object.entries(files)) {
        const lines = text.split("\n").map((l) => l.trim())
        for (let i = 0; i + min <= lines.length; i++) {
            const win = lines.slice(i, i + min)
            if (win.some((l) => trivial.test(l))) continue
            const key = win.join("\n")
            const other = seen.get(key)
            if (other && other !== name) pairs.add([other, name].sort().join(" <-> "))
            else if (!other) seen.set(key, name)
        }
    }
    return [...pairs].map((p) => finding("low", "duplicate", p, `share a block of ${min}+ identical lines`))
}

export function sizeFindings(files: Record<string, string>, max = 800): Finding[] {
    return Object.entries(files)
        .filter(([, t]) => t.split("\n").length > max)
        .map(([f, t]) => finding("low", "large-file", f, `${t.split("\n").length} lines (over ${max})`))
}

// ---- performance ----
export const percentile = (xs: number[], p: number): number => {
    const s = [...xs].sort((a, b) => a - b)
    return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : 0
}
export function perfFindings(samples: Record<string, number[]>, budgetMs: number): Finding[] {
    return Object.entries(samples).flatMap(([route, ms]) => {
        const p95 = percentile(ms, 95)
        return p95 > budgetMs ? [finding("medium", "slow-route", route, `p95 ${Math.round(p95)} ms over the ${budgetMs} ms budget (${ms.length} calls)`)] : []
    })
}
