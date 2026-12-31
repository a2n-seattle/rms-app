import { CHUNK_SIZE, ITEM_HISTORY_CAP, USER_HISTORY_CAP, rollover } from "../../../src/db/HistoryChunks"
import { UserTable } from "../../../src/db/UserTable"
import { ItemTable } from "../../../src/db/ItemTable"
import { LocalDBClient } from "../../../__dev__/db/LocalDBClient"
import { DBSeed, TestConstants, TestTimestamps } from "../../../__dev__/db/DBTestConstants"

const ids = (from: number, to: number): string[] => Array.from({ length: to - from }, (_, i) => `h${from + i}`)

describe("rollover", () => {
    test("returns undefined while the append still fits (cap - 1 and empty)", () => {
        expect(rollover(ids(0, 99), undefined, 100)).toBeUndefined()
        expect(rollover([], undefined, 100)).toBeUndefined()
    })

    test("a list at the cap moves the oldest 50 ids into chunk 1, oldest first", () => {
        const list = ids(0, 100)
        const r = rollover(list, undefined, 100)!
        expect(r.moved).toEqual(ids(0, 50))
        expect(r.remaining).toEqual(ids(50, 100))
        expect(r.chunkNumber).toBe(1)
    })

    test("past the cap and with existing chunks numbers the next chunk", () => {
        const r = rollover(ids(0, 101), 3, 100)!
        expect(r.moved).toEqual(ids(0, 50))
        expect(r.remaining).toEqual(ids(50, 101))
        expect(r.chunkNumber).toBe(4)
    })

    test("a list shorter than a chunk (item cap 50) moves all of it", () => {
        const r = rollover(ids(0, 50), 0, ITEM_HISTORY_CAP)!
        expect(r.moved).toHaveLength(CHUNK_SIZE)
        expect(r.remaining).toEqual([])
    })
})

function userWith(history: string[], extra: object = {}) {
    const seed: any = {
        main: {}, items: {}, batch: {}, tags: {}, history: {}, schedule: {}, transactions: {},
        user: { u: { id: "u", owned: [], reserved: [], borrowed: [], history, ...extra } }
    }
    const client = new LocalDBClient(seed)
    return { client, db: client.getDB() as any, table: new UserTable(client) }
}

describe("UserTable.addHistory rollover", () => {
    test("below the cap just appends and writes no chunk", async () => {
        const { table, db } = userWith(ids(0, 99))
        await table.addHistory("u", "new")
        expect(db.user.u.history).toEqual([...ids(0, 99), "new"])
        expect(db.user.u.historyChunks).toBeUndefined()
        expect(Object.keys(db.user)).toEqual(["u"])
    })

    test("at the cap writes chunk 1 then trims the row and bumps historyChunks", async () => {
        const { table, db } = userWith(ids(0, 100))
        await table.addHistory("u", "new")
        expect(db.user["u#history#1"]).toEqual({ id: "u#history#1", ids: ids(0, 50) })
        expect(db.user.u.history).toEqual([...ids(50, 100), "new"])
        expect(db.user.u.historyChunks).toBe(1)
    })

    test("numbers the next chunk from the existing counter", async () => {
        const { table, db } = userWith(ids(100, 200), { historyChunks: 2 })
        await table.addHistory("u", "new")
        expect(db.user["u#history#3"].ids).toEqual(ids(100, 150))
        expect(db.user.u.historyChunks).toBe(3)
    })

    test("a failed second write leaves the ids in both places", async () => {
        const { client, table, db } = userWith(ids(0, 100))
        const update = client.update.bind(client)
        client.update = jest.fn(async () => { throw new Error("boom") }) as any
        await expect(table.addHistory("u", "new")).rejects.toThrow("boom")
        client.update = update
        expect(db.user["u#history#1"].ids).toEqual(ids(0, 50))
        expect(db.user.u.history).toEqual(ids(0, 100))
        expect(db.user.u.historyChunks).toBeUndefined()
    })

    test("a lost race is retried once against a fresh read", async () => {
        const { client, table, db } = userWith(ids(0, 100))
        const update = client.update.bind(client)
        let first = true
        client.update = jest.fn(async (p: any) => {
            if (first) {
                // another writer appends between our read and our conditional write
                first = false
                db.user.u.history.push("raced")
            }
            return update(p)
        }) as any
        await table.addHistory("u", "new")
        expect(db.user.u.history).toEqual([...ids(50, 100), "raced", "new"])
        expect(db.user.u.historyChunks).toBe(1)
        expect(db.user["u#history#1"].ids).toEqual(ids(0, 50))
    })

    test("a second lost race surfaces the error", async () => {
        const { client, table, db } = userWith(ids(0, 100))
        const update = client.update.bind(client)
        client.update = jest.fn(async (p: any) => {
            db.user.u.history.push("raced")
            return update(p)
        }) as any
        await expect(table.addHistory("u", "new")).rejects.toMatchObject({ name: "ConditionalCheckFailedException" })
    })

    test("a user row without history still initialises the list", async () => {
        const seed: any = { main: {}, items: {}, batch: {}, tags: {}, history: {}, schedule: {}, transactions: {}, user: { u: { id: "u", owned: [], reserved: [], borrowed: [] } } }
        const client = new LocalDBClient(seed)
        await new UserTable(client).addHistory("u", "h1")
        expect((client.getDB() as any).user.u.history).toEqual(["h1"])
    })

    test("getHistoryChunk reads a chunk, or undefined when missing", async () => {
        const { table } = userWith([])
        await expect(table.getHistoryChunk("u", 1)).resolves.toBeUndefined()
    })

    test("caps match the plan", () => {
        expect([USER_HISTORY_CAP, ITEM_HISTORY_CAP, CHUNK_SIZE]).toEqual([100, 50, 50])
    })
})

describe("ItemTable history rollover", () => {
    function itemDb(history: string[], extra: object = {}) {
        const client = new LocalDBClient(DBSeed.ONE_NAME)
        const db: any = client.getDB()
        db.items[TestConstants.ITEM_ID].history = history
        Object.assign(db.items[TestConstants.ITEM_ID], extra)
        return { client, db, table: new ItemTable(client) }
    }

    test("past 50 ids the oldest 50 go to a chunk row in the history table, not the items table", async () => {
        const { table, db } = itemDb(ids(0, 50))
        Date.now = jest.fn(() => TestTimestamps.BORROW_ITEM)
        const key = await table.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "borrow", "n")

        const chunkKey = `${TestConstants.ITEM_ID}#history#1`
        expect(db.history[chunkKey]).toEqual({ id: chunkKey, ids: ids(0, 50) })
        expect(db.items[chunkKey]).toBeUndefined()
        expect(Object.keys(db.items)).not.toContain(chunkKey)
        expect(db.items[TestConstants.ITEM_ID].history).toEqual([key])
        expect(db.items[TestConstants.ITEM_ID].historyChunks).toBe(1)
        expect(key).not.toContain("#")
    })

    test("below the cap just appends the new id", async () => {
        const { table, db } = itemDb(ids(0, 49))
        Date.now = jest.fn(() => TestTimestamps.BORROW_ITEM)
        const key = await table.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "borrow", "n")
        expect(db.items[TestConstants.ITEM_ID].history).toEqual([...ids(0, 49), key])
        expect(db.items[TestConstants.ITEM_ID].historyChunks).toBeUndefined()
    })

    test("a failed trim write surfaces and leaves the ids in the row and the chunk", async () => {
        const { client, table, db } = itemDb(ids(0, 50))
        const update = client.update.bind(client)
        let calls = 0
        client.update = jest.fn(async (p: any) => {
            if (++calls === 2) { throw new Error("boom") } // 1 = borrower flip, 2 = rollover
            return update(p)
        }) as any
        await expect(table.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "borrow", "n")).rejects.toThrow("boom")
        expect(db.items[TestConstants.ITEM_ID].history).toEqual(ids(0, 50))
        expect(db.history[`${TestConstants.ITEM_ID}#history#1`].ids).toEqual(ids(0, 50))
    })
})
