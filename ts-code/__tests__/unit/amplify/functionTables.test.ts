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

    // GH-414: the user-table check above only covers one table and one way of reaching it. Every
    // table class an API file imports needs its table declared (GetBorrowGroup used ScheduleTable
    // but only declared "items"), and ScheduleTable.listByBorrower reads UserTable internally, so
    // calling it needs "user" even though the API file never imports UserTable (ListReservations).
    // TransactionsTable is the SMS-only flow's state and isn't deployed to these functions, so it
    // is deliberately not checked.
    const TABLE_BY_CLASS: Record<string, string> = {
        ItemTable: "items",
        MainTable: "main",
        ScheduleTable: "schedule",
        UserTable: "user",
        HistoryTable: "history",
        BatchTable: "batch",
        TagTable: "tags",
    }

    function requiredTables(apiSource: string): string[] {
        const required = Object.keys(TABLE_BY_CLASS)
            .filter((cls) => new RegExp(`import\\s*\\{[^}]*\\b${cls}\\b[^}]*\\}\\s*from`).test(apiSource))
            .map((cls) => TABLE_BY_CLASS[cls])
        if (/\blistByBorrower\(/.test(apiSource)) {
            required.push("user")
        }
        return [...new Set(required)]
    }

    test("requiredTables sees imports and the listByBorrower indirection", () => {
        expect(requiredTables('import { ItemTable } from "../db/ItemTable"\nimport { ScheduleTable, ListByBorrowerResult } from "../db/ScheduleTable"'))
            .toEqual(["items", "schedule"])
        expect(requiredTables('import { ScheduleTable } from "../db/ScheduleTable"\nthis.scheduleTable.listByBorrower(b)'))
            .toEqual(["schedule", "user"])
        expect(requiredTables('import { TransactionsTable } from "../db/TransactionsTable"')).toEqual([])
    })

    test.each(FUNCTIONS.map((fn) => [fn.dir, fn] as const))(
        "%s declares every table its API class needs",
        (_dir, fn) => {
            const apiFile = path.join(API_DIR, `${fn.handlerName}.ts`)
            if (!fs.existsSync(apiFile)) return
            const required = requiredTables(fs.readFileSync(apiFile, "utf8"))
            expect(fn.tables).toEqual(expect.arrayContaining(required))
        }
    )

    test.each([
        ["get-borrow-group", ["items", "schedule"]],
        ["list-reservations", ["schedule", "user"]],
    ])("%s declares exactly the tables it reads (GH-414)", (dir, expected) => {
        const fn = FUNCTIONS.find((f) => f.dir === dir)
        expect(fn).toBeDefined()
        expect([...fn!.tables].sort()).toEqual([...(expected as string[])].sort())
    })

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
