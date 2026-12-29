import { LocalDBClient } from "../../../__dev__/db/LocalDBClient"
import { UserTable } from "../../../src/db/UserTable"
import { UserSchema } from "../../../src/db/Schemas"

const USER_ID = "user-1"

function tableWith(user: Partial<UserSchema>): { table: UserTable, db: any } {
    const seed: any = {
        main: {}, items: {}, batch: {}, tags: {}, history: {}, schedule: {}, transactions: {},
        user: { [USER_ID]: { id: USER_ID, ...user } }
    }
    const client = new LocalDBClient(seed) // deep-copies the seed, so read results back via getDB()
    return { table: new UserTable(client), db: client.getDB() }
}

test('appends to a list that already exists', async () => {
    const { table, db } = tableWith({ owned: [], reserved: [], borrowed: ["a"], history: [] })

    await table.addBorrowed(USER_ID, "b")

    expect(db.user[USER_ID].borrowed).toEqual(["a", "b"])
})

// Regression (GH-415): the e2e user's row predates `history`, so BorrowItem's addHistory ran
// `list_append(history, ...)` on a missing attribute and every borrow ended in
// "The provided expression refers to an attribute that does not exist in the item".
test('addHistory initialises the list when the row has no `history` attribute', async () => {
    const { table, db } = tableWith({ owned: [], reserved: [], borrowed: [] })
    expect(db.user[USER_ID].history).toBeUndefined()

    await table.addHistory(USER_ID, "h1")
    await table.addHistory(USER_ID, "h2")

    expect(db.user[USER_ID].history).toEqual(["h1", "h2"])
})

test.each([
    ["addOwned", "owned"],
    ["addReserved", "reserved"],
    ["addBorrowed", "borrowed"],
] as const)('%s initialises a missing `%s` list too', async (method, field) => {
    const { table, db } = tableWith({})

    await (table as any)[method](USER_ID, "x")

    expect(db.user[USER_ID][field]).toEqual(["x"])
})

test('removing from a list that does not exist is a no-op instead of a crash', async () => {
    const { table, db } = tableWith({ owned: [], reserved: [], history: [] })

    await expect(table.removeBorrowed(USER_ID, "x")).resolves.toBeUndefined()

    expect(db.user[USER_ID].borrowed).toBeUndefined()
})

test('creates the row with every list when the user does not exist yet', async () => {
    const seed: any = { main: {}, items: {}, batch: {}, tags: {}, history: {}, schedule: {}, transactions: {}, user: {} }
    const client = new LocalDBClient(seed)
    const table = new UserTable(client)

    await table.addHistory("new-user", "h1")

    expect((client.getDB() as any).user["new-user"]).toEqual({ id: "new-user", owned: [], reserved: [], borrowed: [], history: ["h1"] })
})

// GH-435: the borrowed/owned/reserved lists are indexes, so a repeated add must not duplicate an id
// (one removal only clears one copy, which left returned items showing up as borrowed).
test('adding an id that is already in an index list is a no-op', async () => {
    const { table, db } = tableWith({ owned: [], reserved: [], borrowed: ["a"], history: [] })

    await table.addBorrowed(USER_ID, "a")
    await table.addBorrowed(USER_ID, "b")
    await table.addBorrowed(USER_ID, "b")

    expect(db.user[USER_ID].borrowed).toEqual(["a", "b"])
})

test('history is an audit log: adding the same id twice keeps both entries', async () => {
    const { table, db } = tableWith({ owned: [], reserved: [], borrowed: [], history: [] })

    await table.addHistory(USER_ID, "h1")
    await table.addHistory(USER_ID, "h1")

    expect(db.user[USER_ID].history).toEqual(["h1", "h1"])
})

test('removing an id removes every copy of it and leaves the others', async () => {
    const { table, db } = tableWith({ owned: [], reserved: [], borrowed: ["a", "x", "a", "y", "a"], history: [] })

    await table.removeBorrowed(USER_ID, "a")

    expect(db.user[USER_ID].borrowed).toEqual(["x", "y"])
})

describe("removal under a concurrently shifted list", () => {
    // Stub client: the first update loses a race (the list shifted after we read the index), so
    // DynamoDB rejects the conditional write; later updates apply for real.
    function racingTable(failures: number): { table: UserTable, updates: any[], db: any } {
        const seed: any = {
            main: {}, items: {}, batch: {}, tags: {}, history: {}, schedule: {}, transactions: {},
            user: { [USER_ID]: { id: USER_ID, owned: [], reserved: [], borrowed: ["a", "b"], history: [] } }
        }
        const local = new LocalDBClient(seed)
        const updates: any[] = []
        let remaining = failures
        const client: any = {
            get: (params: any) => local.get(params),
            put: (params: any) => local.put(params),
            update: (params: any) => {
                updates.push(params)
                if (remaining-- > 0) {
                    return Promise.reject(Object.assign(new Error("The conditional request failed"), { name: "ConditionalCheckFailedException" }))
                }
                return local.update(params)
            }
        }
        return { table: new UserTable(client), updates, db: local.getDB() }
    }

    test("a removal is conditional on the entry still being there, so a shifted index can't drop another id", async () => {
        const { table, updates } = racingTable(0)

        await table.removeBorrowed(USER_ID, "b")

        expect(updates[0].UpdateExpression).toBe("REMOVE #key[1]")
        expect(updates[0].ConditionExpression).toBe("#key[1] = :val")
        expect(updates[0].ExpressionAttributeValues).toEqual({ ":val": "b" })
    })

    test("a lost race is retried against a fresh read and still removes the right id", async () => {
        const { table, updates, db } = racingTable(1)

        await table.removeBorrowed(USER_ID, "b")

        expect(updates).toHaveLength(2)
        expect(db.user[USER_ID].borrowed).toEqual(["a"])
    })

    test("gives up with the conditional error after five lost races", async () => {
        const { table, updates } = racingTable(100)

        await expect(table.removeBorrowed(USER_ID, "b")).rejects.toThrow("The conditional request failed")
        expect(updates).toHaveLength(5)
    })

    test("any other update error is not retried", async () => {
        const client: any = {
            get: () => Promise.resolve({ Item: { id: USER_ID, borrowed: ["a"] } }),
            update: jest.fn().mockRejectedValue(new Error("boom"))
        }

        await expect(new UserTable(client).removeBorrowed(USER_ID, "a")).rejects.toThrow("boom")
        expect(client.update).toHaveBeenCalledTimes(1)
    })

    test("the re-read before each removal is strongly consistent", async () => {
        const get = jest.fn().mockResolvedValue({ Item: { id: USER_ID, borrowed: [] } })

        await new UserTable({ get } as any).removeBorrowed(USER_ID, "a")

        expect(get.mock.calls[0][0].ConsistentRead).toBe(true)
    })
})
