import * as fs from "fs"
import * as path from "path"

// Root package.json serves the backend only (ts-code/, amplify/, scripts/).
// The Expo / React Native stack belonged to the abandoned frontend/ and must
// not creep back (GH-442).
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "../../../../package.json"), "utf8"))
const names: string[] = [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
]
const banned = /^(react-native|expo|@react-native|@react-navigation|babel-preset-expo|@types\/react-native)/

describe("root package.json dependency hygiene", () => {
    it("lists no react-native or expo packages", () => {
        expect(names.filter(n => banned.test(n))).toEqual([])
    })

    it("has no expo entry point or expo scripts", () => {
        expect(pkg.main).toBeUndefined()
        for (const script of Object.values<string>(pkg.scripts)) {
            expect(script).not.toMatch(/expo/)
        }
    })

    it("keeps the backend runtime dependencies", () => {
        expect(Object.keys(pkg.dependencies)).toEqual(
            expect.arrayContaining(["@aws-sdk/client-dynamodb", "@aws-sdk/lib-dynamodb", "aws-amplify"]))
    })
})
