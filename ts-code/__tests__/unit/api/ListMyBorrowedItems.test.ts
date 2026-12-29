import { ListMyBorrowedItems } from "../../../src/api/ListMyBorrowedItems"
import { DBSeed, TestConstants } from "../../../__dev__/db/DBTestConstants"
import { LocalDBClient } from "../../../__dev__/db/LocalDBClient"
import { ItemsSchema } from "../../../src/db/Schemas"

const BORROWED_ITEM_1: ItemsSchema = {
    id: TestConstants.ITEM_ID,
    familyId: TestConstants.ID,
    name: TestConstants.ITEM_ID,
    notes: TestConstants.NOTES,
    borrower: TestConstants.BORROWER,
    borrowTime: 1000000000010,
    returnTime: 0,
    history: ["1000000000010-123"],
    schedule: []
}

const BORROWED_ITEM_2: ItemsSchema = {
    id: TestConstants.ITEM_ID_2,
    familyId: TestConstants.ID_2,
    name: TestConstants.ITEM_ID_2,
    notes: TestConstants.NOTES_2,
    borrower: TestConstants.BORROWER,
    borrowTime: 1000000000010,
    returnTime: 0,
    history: ["1000000000010-12345"],
    schedule: []
}

test('will list items borrowed by a borrower when they exist', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_BORROWED)
    const api: ListMyBorrowedItems = new ListMyBorrowedItems(dbClient)

    await expect(api.execute({ borrower: TestConstants.BORROWER })).resolves.toEqual({
        items: [BORROWED_ITEM_1, BORROWED_ITEM_2],
        nextPageToken: undefined
    })
})

test('will return no items when borrower does not match', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_BORROWED)
    const api: ListMyBorrowedItems = new ListMyBorrowedItems(dbClient)

    await expect(api.execute({ borrower: TestConstants.BORROWER_2 })).resolves.toEqual({
        items: [],
        nextPageToken: undefined
    })
})

test('will fail when borrower is missing', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_BORROWED)
    const api: ListMyBorrowedItems = new ListMyBorrowedItems(dbClient)

    await expect(api.execute({})).rejects.toThrow("Missing required field 'borrower'")
})

test('will return items in order across a paginated cursor, driven by UserTable.borrowed', async () => {
    const seed: any = {
        main: {},
        items: {
            "a": { id: "a", familyId: "f", name: "a", notes: "", borrower: TestConstants.BORROWER, borrowTime: 0, returnTime: 0, history: [], schedule: [] },
            "b": { id: "b", familyId: "f", name: "b", notes: "", borrower: TestConstants.BORROWER, borrowTime: 0, returnTime: 0, history: [], schedule: [] }
        },
        batch: {}, tags: {}, history: {}, schedule: {}, transactions: {},
        user: { [TestConstants.BORROWER]: { id: TestConstants.BORROWER, owned: [], reserved: [], borrowed: ["a", "b"], history: [] } }
    }
    const dbClient: LocalDBClient = new LocalDBClient(seed)
    const api: ListMyBorrowedItems = new ListMyBorrowedItems(dbClient)

    const page1 = await api.execute({ borrower: TestConstants.BORROWER, limit: 1 })
    expect(page1.items).toEqual([seed.items["a"]])
    expect(page1.nextPageToken).toBeDefined()

    await expect(api.execute({ borrower: TestConstants.BORROWER, limit: 1, pageToken: page1.nextPageToken })).resolves.toEqual({
        items: [seed.items["b"]],
        nextPageToken: undefined
    })
})

test('will return no items when the borrower has no UserTable row yet', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.EMPTY)
    const api: ListMyBorrowedItems = new ListMyBorrowedItems(dbClient)

    await expect(api.execute({ borrower: TestConstants.BORROWER })).resolves.toEqual({
        items: [],
        nextPageToken: undefined
    })
})

// GH-435: UserTable.borrowed can hold ids of items that were already returned (or reassigned);
// the item itself is the source of truth.
function seedWith(borrowed: string[], items: Record<string, any>): any {
    return {
        main: {}, items, batch: {}, tags: {}, history: {}, schedule: {}, transactions: {},
        user: { [TestConstants.BORROWER]: { id: TestConstants.BORROWER, owned: [], reserved: [], borrowed, history: [] } }
    }
}
const itemOf = (id: string, borrower: string): any =>
    ({ id, familyId: "f", name: id, notes: "", borrower, borrowTime: 0, returnTime: borrower ? 0 : 1, history: [], schedule: [] })

test('skips an item in the borrowed index that has already been returned', async () => {
    const seed = seedWith(["a", "b"], { a: itemOf("a", ""), b: itemOf("b", TestConstants.BORROWER) })
    const api = new ListMyBorrowedItems(new LocalDBClient(seed))

    await expect(api.execute({ borrower: TestConstants.BORROWER })).resolves.toEqual({
        items: [seed.items["b"]],
        nextPageToken: undefined
    })
})

test('skips an item now borrowed by someone else', async () => {
    const seed = seedWith(["a"], { a: itemOf("a", TestConstants.BORROWER_2) })
    const api = new ListMyBorrowedItems(new LocalDBClient(seed))

    await expect(api.execute({ borrower: TestConstants.BORROWER })).resolves.toEqual({ items: [], nextPageToken: undefined })
})

test('lists an item once even when its id is duplicated in the index', async () => {
    const seed = seedWith(["a", "a", "a"], { a: itemOf("a", TestConstants.BORROWER) })
    const api = new ListMyBorrowedItems(new LocalDBClient(seed))

    const result = await api.execute({ borrower: TestConstants.BORROWER })

    expect(result.items).toEqual([seed.items["a"]])
})

test('a skipped returned item does not use up a page slot', async () => {
    const seed = seedWith(["a", "b", "c"], { a: itemOf("a", ""), b: itemOf("b", TestConstants.BORROWER), c: itemOf("c", TestConstants.BORROWER) })
    const api = new ListMyBorrowedItems(new LocalDBClient(seed))

    const page1 = await api.execute({ borrower: TestConstants.BORROWER, limit: 1 })
    expect(page1.items).toEqual([seed.items["b"]])

    await expect(api.execute({ borrower: TestConstants.BORROWER, limit: 1, pageToken: page1.nextPageToken })).resolves.toEqual({
        items: [seed.items["c"]],
        nextPageToken: undefined
    })
})
