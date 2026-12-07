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
