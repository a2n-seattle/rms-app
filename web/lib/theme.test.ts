import { readFileSync } from "fs"
import { join } from "path"

/**
 * Contrast guard for the Resound palette in app/globals.css. Parses the token
 * values out of the stylesheet itself, so editing a colour that breaks a pair
 * (e.g. white text on sage, 2.4:1) fails CI instead of shipping.
 */
const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8")
const darkStart = css.indexOf("prefers-color-scheme: dark")
const lightCss = css.slice(0, darkStart)
const darkCss = css.slice(darkStart)

function tokens(block: string): Record<string, string> {
    const out: Record<string, string> = {}
    for (const m of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim()
    return out
}

const light = tokens(lightCss)
const dark = { ...light, ...tokens(darkCss) }

function resolve(all: Record<string, string>, name: string): string {
    let v = all[name]
    while (v && v.startsWith("var(")) v = all[v.slice(4, -1)]
    return v
}

function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function ratio(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
}

const PAIRS: Array<[string, string]> = [
    ["--color-text", "--color-bg"],
    ["--color-text", "--color-surface"],
    ["--color-text-muted", "--color-bg"],
    ["--color-text-muted", "--color-surface"],
    ["--color-text-muted", "--color-surface-2"],
    ["--color-on-primary", "--color-primary"],
    ["--color-on-primary", "--color-primary-hover"],
    ["--color-on-primary", "--color-danger-fill"],
    ["--color-on-primary", "--color-danger-hover"],
    ["--color-on-gold", "--color-gold"],
    ["--color-primary-text", "--color-bg"],
    ["--color-primary-text", "--color-surface"],
    ["--color-text", "--color-alert-bg"],
    ["--color-danger", "--color-alert-overdue-bg"],
    ["--color-success-text", "--color-success-bg"],
]

describe.each([
    ["light", light],
    ["dark", dark],
])("%s theme contrast", (_name, all) => {
    test.each(PAIRS)("%s on %s is at least 4.5:1", (fg, bg) => {
        const f = resolve(all, fg)
        const b = resolve(all, bg)
        expect(f).toMatch(/^#[0-9a-f]{6}$/i)
        expect(b).toMatch(/^#[0-9a-f]{6}$/i)
        expect(ratio(f, b)).toBeGreaterThanOrEqual(4.5)
    })
})

test("uses the Resound palette values", () => {
    expect(resolve(light, "--color-bg").toLowerCase()).toBe("#fdfdf8")
    expect(resolve(light, "--color-text").toLowerCase()).toBe("#303431")
    expect(resolve(light, "--color-text-muted").toLowerCase()).toBe("#576663")
    expect(resolve(light, "--color-primary").toLowerCase()).toBe("#9aa8a2")
    expect(resolve(light, "--color-gold").toLowerCase()).toBe("#cec37d")
    expect(resolve(dark, "--color-bg").toLowerCase()).toBe("#303431")
})
