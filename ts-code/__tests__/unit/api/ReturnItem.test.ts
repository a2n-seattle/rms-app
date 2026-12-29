import { ReturnItem } from "../../../src/api/ReturnItem"
import { DBSeed, TestConstants, TestTimestamps } from "../../../__dev__/db/DBTestConstants"
import { LocalDBClient } from "../../../__dev__/db/LocalDBClient"

test('will return item correctly when id borrowed', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME_BORROWED)
    const api: ReturnItem = new ReturnItem(dbClient)
    
    // Mock Date
    Date.now = jest.fn(() => TestTimestamps.RETURN_ITEM)

    await expect(
        api.execute({
            ids: [ TestConstants.ITEM_ID ],
            borrower: TestConstants.BORROWER,
            notes: TestConstants.NOTES_2
        })
    ).resolves.toEqual(`Successfully returned items '${TestConstants.ITEM_ID}'.`)
    expect(dbClient.getDB()).toEqual(DBSeed.ONE_NAME_RETURNED)
})

test('will record a per-item condition note on the history entry when provided', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME_BORROWED)
    const api: ReturnItem = new ReturnItem(dbClient)

    Date.now = jest.fn(() => TestTimestamps.RETURN_ITEM)

    await api.execute({
        ids: [TestConstants.ITEM_ID],
        borrower: TestConstants.BORROWER,
        notes: TestConstants.NOTES_2,
        conditions: { [TestConstants.ITEM_ID]: "cracked screen" }
    })

    const historyKey = `${TestTimestamps.RETURN_ITEM}-${TestConstants.ITEM_ID}`
    await expect(dbClient.getDB().history[historyKey]).toMatchObject({ condition: "cracked screen" })
})

test('will not record a condition note for an item missing from the conditions map', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME_BORROWED)
    const api: ReturnItem = new ReturnItem(dbClient)

    Date.now = jest.fn(() => TestTimestamps.RETURN_ITEM)

    await api.execute({
        ids: [TestConstants.ITEM_ID],
        borrower: TestConstants.BORROWER,
        notes: TestConstants.NOTES_2,
        conditions: {}
    })

    const historyKey = `${TestTimestamps.RETURN_ITEM}-${TestConstants.ITEM_ID}`
    expect(dbClient.getDB().history[historyKey].condition).toBeUndefined()
})

test('will fail to return item when item is not borrowed', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
    const api: ReturnItem = new ReturnItem(dbClient)
    
    // Mock Date
    Date.now = jest.fn(() => TestTimestamps.RETURN_ITEM)

    await expect(
        api.execute({
            ids: [ TestConstants.ITEM_ID ],
            borrower: TestConstants.BORROWER,
            notes: TestConstants.NOTES_2
        })
    ).rejects.toThrow(`Unable to return item: Borrower in database is '', which isn't equal to the specified borrower of '${TestConstants.BORROWER}'.`)
    expect(dbClient.getDB()).toEqual(DBSeed.ONE_NAME)
})

test('will fail to return item when item is borrowed by somebody else', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME_BORROWED)
    const api: ReturnItem = new ReturnItem(dbClient)
    
    // Mock Date
    Date.now = jest.fn(() => TestTimestamps.RETURN_ITEM)

    await expect(
        api.execute({
            ids: [ TestConstants.ITEM_ID ],
            borrower: TestConstants.BAD_REQUEST,
            notes: TestConstants.NOTES_2
        })
    ).rejects.toThrow(`Unable to return item: Borrower in database is '${TestConstants.BORROWER}', which isn't equal to the specified borrower of '${TestConstants.BAD_REQUEST}'.`)
    expect(dbClient.getDB()).toEqual(DBSeed.ONE_NAME_BORROWED)
})

test('will fail to return item when id does not exist', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME_BORROWED)
    const api: ReturnItem = new ReturnItem(dbClient)
    
    // Mock Date
    Date.now = jest.fn(() => TestTimestamps.RETURN_ITEM)

    await expect(
        api.execute({
            ids: [ TestConstants.BAD_REQUEST ],
            borrower: TestConstants.BORROWER,
            notes: TestConstants.NOTES_2
        })
    ).rejects.toThrow(`Couldn't find item ${TestConstants.BAD_REQUEST} in the database.`)
    expect(dbClient.getDB()).toEqual(DBSeed.ONE_NAME_BORROWED)
})

test('will fail to return item when item ids not passed in', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME_BORROWED)
    const api: ReturnItem = new ReturnItem(dbClient)

    // Mock Date
    Date.now = jest.fn(() => TestTimestamps.RETURN_ITEM)

    await expect(
        api.execute({
            borrower: TestConstants.BORROWER,
            notes: TestConstants.NOTES_2
        })
    ).rejects.toThrow("Missing required field 'ids'")
    expect(dbClient.getDB()).toEqual(DBSeed.ONE_NAME_BORROWED)  // gaurentees DB state is the same start & end
})

test('will fail to return item when item borrower not passed in', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME_BORROWED)
    const api: ReturnItem = new ReturnItem(dbClient)

    // Mock Date
    Date.now = jest.fn(() => TestTimestamps.RETURN_ITEM)

    await expect(
        api.execute({
            ids: [ TestConstants.ITEM_ID ],
            notes: TestConstants.NOTES_2
        })
    ).rejects.toThrow("Missing required field 'borrower'")
    expect(dbClient.getDB()).toEqual(DBSeed.ONE_NAME_BORROWED)
})
// GH-435: ReturnItem removes each id from UserTable.borrowed inside one Promise.all, so the removals
// race. Every returned id must leave the index, none may be dropped by a shifted position.
test('returning several items at once clears every one of them from the borrower\'s borrowed index', async () => {
    const ids = ["a", "b", "c", "d"]
    const items: any = {}
    ids.forEach((id) => {
        items[id] = { id, familyId: "f", name: id, notes: "", borrower: TestConstants.BORROWER, borrowTime: 1, returnTime: 0, history: [], schedule: [] }
    })
    const seed: any = {
        main: {}, items, batch: {}, tags: {}, history: {}, schedule: {}, transactions: {},
        user: { [TestConstants.BORROWER]: { id: TestConstants.BORROWER, owned: [], reserved: [], borrowed: ["x", ...ids], history: [] } }
    }
    const dbClient: LocalDBClient = new LocalDBClient(seed)

    await new ReturnItem(dbClient).execute({ ids, borrower: TestConstants.BORROWER, notes: TestConstants.NOTES })

    expect((dbClient.getDB() as any).user[TestConstants.BORROWER].borrowed).toEqual(["x"])
})
