import { cleanCode, findUrl, isLoggedOut, loginStage, PANE_LOGIN, stripAnsi } from "../../../__dev__/devloop/paneLogin"

// One sample per screen text. Removing or rewording an entry of PANE_LOGIN makes its sample stop matching and fails here.
const SAMPLES: Record<keyof typeof PANE_LOGIN, string[]> = {
    loggedOut: ["Not logged in", "Please run /login", "OAuth token has expired", "Invalid API key"],
    menu: ["Select login method", "Claude account with subscription"],
    pasteCode: ["Paste code here"],
    done: ["Login successful", "Logged in as me@example.com"],
    failed: ["OAuth error", "Invalid code", "Login failed"],
}

describe("PANE_LOGIN", () => {
    it.each(Object.keys(SAMPLES) as Array<keyof typeof PANE_LOGIN>)("%s: every text is present and matches its sample", (stage) => {
        expect(PANE_LOGIN[stage]).toHaveLength(SAMPLES[stage].length)
        for (const sample of SAMPLES[stage]) expect(PANE_LOGIN[stage].some((re) => re.test(sample))).toBe(true)
    })
    it("has exactly the five stages", () => {
        expect(Object.keys(PANE_LOGIN).sort()).toEqual(["done", "failed", "loggedOut", "menu", "pasteCode"])
    })
})

const LINK = "https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz"
describe("loginStage", () => {
    it("reads each stage off the pane", () => {
        expect(loginStage("> hello\nNot logged in · Please run /login")).toBe("logged-out")
        expect(loginStage("Select login method:\n 1. Claude account with subscription")).toBe("menu")
        expect(loginStage(`Browser didn't open? Use the url below\n${LINK}\nPaste code here if prompted >`)).toBe("code")
        expect(loginStage("Login successful. Press Enter to continue")).toBe("done")
        expect(loginStage(`${LINK}\nPaste code here\nOAuth error: invalid`)).toBe("failed")
        expect(loginStage("> working on issue 472")).toBe("none")
    })
    it("pasteCode without a link is not the code stage", () => {
        expect(loginStage("Paste code here if prompted >")).toBe("none")
    })
    it("only the tail counts for logged-out", () => {
        const old = "Not logged in\n" + Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n")
        expect(isLoggedOut(old)).toBe(false)
        expect(isLoggedOut(`${old}\nPlease run /login`)).toBe(true)
    })
})

describe("findUrl / cleanCode / stripAnsi", () => {
    it("returns only claude.com, claude.ai and console.anthropic.com https links", () => {
        expect(findUrl(`x ${LINK} y`)).toBe(LINK)
        expect(findUrl("see https://claude.com/cai/oauth/authorize?x=1")).toBe("https://claude.com/cai/oauth/authorize?x=1")
        expect(findUrl("https://evil.example/claude.ai/login")).toBeNull()
        expect(findUrl("http://claude.ai/login")).toBeNull()
        expect(findUrl("https://claude.ai.evil.example/login")).toBeNull()
    })
    it("joins a link wrapped over two lines", () => {
        expect(findUrl("https://claude.ai/oauth/authorize?code=true\n&client_id=abc&state=xyz\n\nnext")).toBe("https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz")
    })
    it("accepts one word codes and refuses the rest", () => {
        expect(cleanCode("  abc-DEF_123#xyz~%+/= ")).toBe("abc-DEF_123#xyz~%+/=")
        expect(cleanCode("two words")).toBeNull()
        expect(cleanCode("")).toBeNull()
        expect(cleanCode("a".repeat(401))).toBeNull()
        expect(cleanCode("a;rm -rf")).toBeNull()
        expect(cleanCode(42 as unknown)).toBe("42")
        expect(cleanCode(null)).toBeNull()
    })
    it("strips colour codes and carriage returns", () => {
        expect(stripAnsi("\u001b[31mred\u001b[0m\r\nok")).toBe("red\nok")
    })
})
