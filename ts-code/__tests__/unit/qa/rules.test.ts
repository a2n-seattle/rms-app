import {
    consistencyFindings, docFindings, duplicateBlocks, kebab, perfFindings, percentile, riskyFindings,
    routesFromResource, secretFindings, sizeFindings, skipFindings, summarizeCredentialGates, untestedSources
} from "../../../__dev__/qa/rules"

describe("kebab", () => {
    test("converts the handler names to function and route names", () => {
        expect(kebab("AddItem")).toBe("add-item")
        expect(kebab("ListMyBorrowedItems")).toBe("list-my-borrowed-items")
    })
})

describe("security", () => {
    test("flags a GitHub token and an AWS key id, with the line", () => {
        const text = `a\nconst t = "ghp_${"a".repeat(36)}"\nconst k = "AKIA${"A".repeat(16)}"\n`
        expect(secretFindings("x.ts", text).map((f) => f.msg).sort()).toEqual(["AWS key id", "GitHub token"])
        expect(secretFindings("x.ts", text)[0].where).toMatch(/^x\.ts:\d+$/)
    })
    test("ignores placeholders, lockfiles and images", () => {
        expect(secretFindings("x.ts", `password = "${"x".repeat(40)}"`)).toEqual([])
        expect(secretFindings("package-lock.json", `"AKIA${"A".repeat(16)}"`)).toEqual([])
        expect(secretFindings("a.png", "-----BEGIN " + "PRIVATE KEY-----")).toEqual([])
    })
    test("flags eval and dangerouslySetInnerHTML outside tests only", () => {
        expect(riskyFindings("web/a.tsx", "eval(x)\n<div dangerouslySetInnerHTML={y}/>").map((f) => f.msg)).toEqual(["eval()", "dangerouslySetInnerHTML"])
        expect(riskyFindings("ts-code/__tests__/unit/a.test.ts", "eval(x)")).toEqual([])
    })
    test("still flags a real private key at a normal path", () => {
        const f = secretFindings("ts-code/src/a.ts", "x\n-----BEGIN " + "RSA PRIVATE KEY-----")
        expect(f.map((x) => [x.sev, x.msg, x.where])).toEqual([["high", "private key", "ts-code/src/a.ts:2"]])
    })
    test("skips only the scanner's own rules.ts for risky patterns", () => {
        const text = "eval(x)"
        expect(riskyFindings("ts-code/__dev__/qa/rules.ts", text)).toEqual([])
        expect(riskyFindings("ts-code/src/api/X.ts", text).map((f) => f.msg)).toEqual(["eval()"])
        expect(riskyFindings("ts-code/__dev__/other.ts", text).map((f) => f.msg)).toEqual(["eval()"])
    })
    test("does not flag the CDK Function construct under amplify/", () => {
        expect(riskyFindings("amplify/functions/apiFunction.ts", "return new Function(scope, id)")).toEqual([])
    })
    test("reads route names from the API definition", () => {
        const text = `const routes = [\n  ["add-item", functions.addItem],\n  ["list-items", functions.listItems],\n]`
        expect(routesFromResource(text)).toEqual(["add-item", "list-items"])
    })
})

describe("tests", () => {
    test(".only is high, skip/todo are low", () => {
        const f = skipFindings("a.test.ts", "test" + ".only('a', f)\nit.skip('b', f)\nxit('c', f)")
        expect(f.map((x) => [x.sev, x.rule])).toEqual([["high", "only"], ["low", "skipped-test"], ["low", "skipped-test"]])
        expect(skipFindings("a.test.ts", "test('a', f)")).toEqual([])
    })
    const SK = "test" + ".skip("   // split so the QA scan does not flag this fixture
    const G = SK + '!TEST_EMAIL || !TEST_PASSWORD, "Missing RMS_TEST_USER_EMAIL/RMS_TEST_USER_PASSWORD")'
    test("a top-level credential guard is info, not a skipped-test low", () => {
        expect(skipFindings("a.spec.ts", `import x\n${G}\n`).map((x) => [x.sev, x.rule, x.where])).toEqual([["info", "credential-gated", "a.spec.ts:2"]])
    })
    test("bare skip, fixme, todo, describe.skip and an indented guard-like skip stay low", () => {
        const f = skipFindings("a.spec.ts", `${SK}"name", () => {})\ntest.fixme("n", f)\ntest.todo("t")\ndescribe${".skip("}"d", f)\n`)
        expect(f.map((x) => [x.sev, x.rule])).toEqual(Array(4).fill(["low", "skipped-test"]))
    })
    test("a .skip inside a test body is low even with a Missing reason", () => {
        const f = skipFindings("a.spec.ts", `test("a", async () => {\n    ${G}\n})\n`)
        expect(f.map((x) => [x.sev, x.rule])).toEqual([["low", "skipped-test"]])
    })
    test(".only is still high next to a guard", () => {
        const f = skipFindings("a.spec.ts", `${G}\ntest` + `.only("a", f)\n`)
        expect(f.map((x) => x.sev).sort()).toEqual(["high", "info"])
    })
    test("the guards collapse into one info finding counting specs", () => {
        const all = [...skipFindings("a.spec.ts", G), ...skipFindings("b.spec.ts", G), ...skipFindings("c.test.ts", "it" + ".skip('x', f)")]
        const out = summarizeCredentialGates(all)
        expect(out.map((x) => [x.sev, x.rule, x.msg])).toEqual([
            ["low", "skipped-test", "skipped test"],
            ["info", "credential-gated", "2 specs are credential-gated and run only with RMS_TEST_USER_*"]
        ])
        expect(summarizeCredentialGates([])).toEqual([])
    })
    test("a source file with no mirrored test is reported", () => {
        const files = ["ts-code/src/api/AddItem.ts", "ts-code/src/api/GetItem.ts", "ts-code/__tests__/unit/api/AddItem.test.ts", "ts-code/src/injection/x.ts"]
        expect(untestedSources(files).map((f) => f.where)).toEqual(["ts-code/src/api/GetItem.ts"])
    })
    test("Schemas.ts (interfaces only) needs no test", () => {
        expect(untestedSources(["ts-code/src/db/Schemas.ts"])).toEqual([])
    })
})

describe("consistency", () => {
    const files = [
        "ts-code/src/handlers/api/AddItem.ts", "ts-code/src/handlers/api/APIHelper.ts", "ts-code/src/api/AddItem.ts",
        "amplify/functions/add-item/resource.ts",
    ]
    test("a fully wired handler has no findings (APIHelper is not a handler)", () => {
        expect(consistencyFindings({ files, routes: ["add-item"] })).toEqual([])
    })
    test("reports a missing api class, function and route, an orphan route and tracked build output", () => {
        const out = consistencyFindings({
            files: ["ts-code/src/handlers/api/GetItem.ts", "amplify/functions/x/build/index.js"], routes: ["ghost"]
        })
        expect(out.map((f) => f.rule).sort()).toEqual([
            "handler-without-api", "handler-without-function", "handler-without-route", "route-without-handler", "tracked-build-output"
        ])
    })
})

describe("docs", () => {
    const exists = (p: string) => p === "ts-code/src/api"
    test("flags a missing documented path and a missing npm script, but not generated outputs", () => {
        const text = "see `ts-code/src/api/` and `ts-code/src/gone.ts` and `amplify/functions/x/build/` and `amplify_outputs.json`\nrun `npm run build` then `npm run nope`"
        const out = docFindings("CLAUDE.md", text, exists, ["build"])
        expect(out.map((f) => [f.rule, f.msg.includes("gone.ts") || f.msg.includes("nope")])).toEqual([
            ["doc-path-missing", true], ["doc-script-missing", true]
        ])
    })
})

describe("docs (web scripts)", () => {
    test("accepts a script that only web/package.json has", () => {
        expect(docFindings("CLAUDE.md", "run `npm run test:e2e`", () => true, ["build"], ["test:e2e"])).toEqual([])
    })
    test("reports a script that neither package.json has", () => {
        const out = docFindings("CLAUDE.md", "run `npm run nope`", () => true, ["build"], ["test:e2e"])
        expect(out.map((f) => [f.rule, f.msg])).toEqual([["doc-script-missing", "documents `npm run nope`, which is in neither package.json nor web/package.json"]])
    })
    test("still reports a dead path", () => {
        expect(docFindings("CLAUDE.md", "see `ts-code/src/gone.ts`", () => false, ["build"], ["x"]).map((f) => f.rule)).toEqual(["doc-path-missing"])
    })
})

describe("docs (other repos)", () => {
    test("a path on a line that names jyau-life is not checked", () => {
        const text = "A manager session (`jyau-life`'s `scripts/mac-manager`) works issues.\nSee `scripts/missing.mjs`."
        expect(docFindings("CLAUDE.md", text, () => false, []).map((f) => f.msg)).toEqual(["documents `scripts/missing.mjs`, which does not exist"])
    })
})

describe("quality", () => {
    const block = Array.from({ length: 10 }, (_, i) => `const value${i} = compute(${i})`).join("\n")
    test("finds a block shared by two files, not within one file", () => {
        expect(duplicateBlocks({ "a.ts": block, "b.ts": `x\n${block}\ny` }).map((f) => f.where)).toEqual(["a.ts <-> b.ts"])
        expect(duplicateBlocks({ "a.ts": `${block}\n${block}` })).toEqual([])
    })
    test("ignores blocks of braces and imports", () => {
        const trivialBlock = Array.from({ length: 10 }, () => "}").join("\n")
        expect(duplicateBlocks({ "a.ts": trivialBlock, "b.ts": trivialBlock })).toEqual([])
    })
    test("flags only files over the line limit", () => {
        expect(sizeFindings({ "big.ts": "x\n".repeat(900), "ok.ts": "x" }).map((f) => f.where)).toEqual(["big.ts"])
    })
})

describe("performance", () => {
    test("percentile picks the nearest rank", () => {
        expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10)
        expect(percentile([5], 50)).toBe(5)
        expect(percentile([], 95)).toBe(0)
    })
    test("a route over budget is flagged, one under is not", () => {
        const out = perfFindings({ "list-items": [100, 200, 9000], "list-batches": [10, 20, 30] }, 3000)
        expect(out.map((f) => f.where)).toEqual(["list-items"])
        expect(out[0].msg).toContain("9000 ms")
    })
})
