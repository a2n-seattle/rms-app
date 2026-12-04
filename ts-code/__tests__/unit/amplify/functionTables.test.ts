import * as fs from "fs"
import * as path from "path"

/**
 * Guards GH-395: a Lambda only gets a `STORAGE_<TABLE>_NAME` env var (and
 * IAM access) for tables named in its `amplify/functions/<dir>/resource.ts`
 * list. ts-code's `*_TABLE` constants are `process.env.STORAGE_*_NAME`, so a
 * handler that touches a table its resource.ts doesn't declare calls DynamoDB
 * with `TableName: undefined` -- surfacing as "Value null at 'tableName'",
 * returned as a 400 and rethrown by web/'s callRmsApi as a page 500. That
 * was the real cause of GH-395 (not Amplify Hosting): GH-384 made five list
 * endpoints read UserTable without adding "user" to their table lists.
 *
 * This test runs from ts-output/__tests__/unit/amplify/, so the repo root is
 * four directories up; it reads .ts source rather than compiled output
 * because amplify/ isn't compiled into ts-output.
 */
const REPO_ROOT = path.resolve(__dirname, "../../../..")
const FUNCTIONS_DIR = path.join(REPO_ROOT, "amplify/functions")
const API_DIR = path.join(REPO_ROOT, "ts-code/src/api")

interface FunctionDef {
    dir: string
    handlerName: string
    tables: string[]
}

function readFunctions(): FunctionDef[] {
    return fs.readdirSync(FUNCTIONS_DIR)
        .filter((dir) => fs.existsSync(path.join(FUNCTIONS_DIR, dir, "resource.ts")))
        .map((dir) => {
            const source = fs.readFileSync(path.join(FUNCTIONS_DIR, dir, "resource.ts"), "utf8")
            const handler = source.match(/"handlers\/api\/(\w+)\.handler"/)
            const lists = source.match(/\[[^\]]*\]/g) ?? []
            const tables = lists.length > 0 ? (lists[lists.length - 1].match(/"(\w+)"/g) ?? []).map((t) => t.replace(/"/g, "")) : []
            return { dir, handlerName: handler ? handler[1] : "", tables }
        })
        .filter((fn) => fn.handlerName !== "")
}

const FUNCTIONS = readFunctions()

describe("amplify function table lists", () => {
    test("finds the API functions to check", () => {
        expect(FUNCTIONS.length).toBeGreaterThan(20)
    })

    test.each(FUNCTIONS.map((fn) => [fn.dir, fn] as const))(
        "%s declares the user table when its API class uses UserTable",
        (_dir, fn) => {
            const apiFile = path.join(API_DIR, `${fn.handlerName}.ts`)
            if (!fs.existsSync(apiFile)) return
            const usesUserTable = /\bUserTable\b/.test(fs.readFileSync(apiFile, "utf8"))
            if (usesUserTable) {
                expect(fn.tables).toContain("user")
            }
        }
    )

    // ListUpcomingReservations reaches UserTable only through
    // ScheduleTable.listByBorrower, which the import check above can't see.
    test.each([
        ["list-history", ["history", "user"]],
        ["list-my-borrowed-items", ["items", "user"]],
        ["list-my-owned-items", ["main", "user"]],
        ["list-overdue-items", ["items", "schedule", "user"]],
        ["list-upcoming-reservations", ["schedule", "user"]],
    ])("%s declares exactly the tables it reads", (dir, expected) => {
        const fn = FUNCTIONS.find((f) => f.dir === dir)
        expect(fn).toBeDefined()
        expect([...fn!.tables].sort()).toEqual([...(expected as string[])].sort())
    })
})
