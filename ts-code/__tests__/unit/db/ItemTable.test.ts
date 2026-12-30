import { ItemTable } from "../../../src/db/ItemTable"
import { MainTable } from "../../../src/db/MainTable"
import { DBSeed, TestConstants, TestTimestamps } from "../../../__dev__/db/DBTestConstants"
import { ITEMS_TABLE } from "../../../src/db/Schemas"
import { LocalDBClient } from "../../../__dev__/db/LocalDBClient"

beforeEach(() => {
    MainTable.prototype["generateId"] = jest.fn(() => TestConstants.ID)
})

test('will default name to id when not provided', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.EMPTY)
    const mainTable: MainTable = new MainTable(dbClient)
    const itemTable: ItemTable = new ItemTable(dbClient)

    const familyId = await mainTable.create(TestConstants.DISPLAYNAME, TestConstants.DESCRIPTION, TestConstants.OWNER, TestConstants.LOCATION)
    await itemTable.create(TestConstants.ITEM_ID, familyId, TestConstants.NOTES)

    await expect(itemTable.get(TestConstants.ITEM_ID)).resolves.toEqual({
        id: TestConstants.ITEM_ID,
        familyId: TestConstants.ID,
        name: TestConstants.ITEM_ID,
        borrower: "",
        borrowTime: 0,
        returnTime: 0,
        notes: TestConstants.NOTES,
        history: [],
        schedule: []
    })
})

test('will use provided name instead of defaulting to id', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.EMPTY)
    const mainTable: MainTable = new MainTable(dbClient)
    const itemTable: ItemTable = new ItemTable(dbClient)

    const familyId = await mainTable.create(TestConstants.DISPLAYNAME, TestConstants.DESCRIPTION, TestConstants.OWNER, TestConstants.LOCATION)
    await itemTable.create(TestConstants.ITEM_ID, familyId, TestConstants.NOTES, TestConstants.FRIENDLY_NAME)

    await expect(itemTable.get(TestConstants.ITEM_ID)).resolves.toEqual({
        id: TestConstants.ITEM_ID,
        familyId: TestConstants.ID,
        name: TestConstants.FRIENDLY_NAME,
        borrower: "",
        borrowTime: 0,
        returnTime: 0,
        notes: TestConstants.NOTES,
        history: [],
        schedule: []
    })
})

test('will set borrowTime and clear returnTime on borrow', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
    const itemTable: ItemTable = new ItemTable(dbClient)

    Date.now = jest.fn(() => TestTimestamps.BORROW_ITEM)

    await itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "borrow", TestConstants.NOTES)

    await expect(itemTable.get(TestConstants.ITEM_ID)).resolves.toMatchObject({
        borrower: TestConstants.BORROWER,
        borrowTime: TestTimestamps.BORROW_ITEM,
        returnTime: 0
    })
})

test('will set returnTime and keep borrowTime on return', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME_BORROWED)
    const itemTable: ItemTable = new ItemTable(dbClient)

    Date.now = jest.fn(() => TestTimestamps.RETURN_ITEM)

    await itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "return", TestConstants.NOTES)

    await expect(itemTable.get(TestConstants.ITEM_ID)).resolves.toMatchObject({
        borrower: "",
        borrowTime: TestTimestamps.BORROW_ITEM,
        returnTime: TestTimestamps.RETURN_ITEM
    })
})

test('will record borrowGroupId on borrow when provided', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
    const itemTable: ItemTable = new ItemTable(dbClient)

    Date.now = jest.fn(() => TestTimestamps.BORROW_ITEM)

    await itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "borrow", TestConstants.NOTES, TestConstants.RESERVATION_ID)

    await expect(itemTable.get(TestConstants.ITEM_ID)).resolves.toMatchObject({
        borrowGroupId: TestConstants.RESERVATION_ID
    })
})

test('will not set borrowGroupId on borrow when not provided', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
    const itemTable: ItemTable = new ItemTable(dbClient)

    Date.now = jest.fn(() => TestTimestamps.BORROW_ITEM)

    await itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "borrow", TestConstants.NOTES)

    const entry = await itemTable.get(TestConstants.ITEM_ID)
    expect(entry.borrowGroupId).toBeUndefined()
})

test('will clear borrowGroupId on return', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME_BORROWED)
    const itemTable: ItemTable = new ItemTable(dbClient)
    dbClient.getDB().items[TestConstants.ITEM_ID].borrowGroupId = TestConstants.RESERVATION_ID

    Date.now = jest.fn(() => TestTimestamps.RETURN_ITEM)

    await itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "return", TestConstants.NOTES)

    const entry = await itemTable.get(TestConstants.ITEM_ID)
    expect(entry.borrowGroupId).toBeUndefined()
})

test('will record condition on the history entry on return when provided', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME_BORROWED)
    const itemTable: ItemTable = new ItemTable(dbClient)

    Date.now = jest.fn(() => TestTimestamps.RETURN_ITEM)

    await itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "return", TestConstants.NOTES, undefined, "cracked screen")

    const historyKey = `${TestTimestamps.RETURN_ITEM}-${TestConstants.ITEM_ID}`
    await expect(dbClient.getDB().history[historyKey]).toMatchObject({ condition: "cracked screen" })
})

test('changeBorrower resolves the generated history entry\'s id', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
    const itemTable: ItemTable = new ItemTable(dbClient)

    Date.now = jest.fn(() => TestTimestamps.BORROW_ITEM)

    await expect(
        itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "borrow", TestConstants.NOTES)
    ).resolves.toEqual(`${TestTimestamps.BORROW_ITEM}-${TestConstants.ITEM_ID}`)
})

test('will not record condition on the history entry on borrow', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
    const itemTable: ItemTable = new ItemTable(dbClient)

    Date.now = jest.fn(() => TestTimestamps.BORROW_ITEM)

    await itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "borrow", TestConstants.NOTES, undefined, "cracked screen")

    const historyKey = `${TestTimestamps.BORROW_ITEM}-${TestConstants.ITEM_ID}`
    expect(dbClient.getDB().history[historyKey].condition).toBeUndefined()
})

describe('changeBorrower writes the borrower fields in one conditional UpdateItem', () => {
    const itemUpdates = (dbClient: LocalDBClient) => jest.spyOn(dbClient, "update")

    test('borrow with a group id: one update with the exact expression, values and condition', async () => {
        const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
        const itemTable: ItemTable = new ItemTable(dbClient)
        const spy = itemUpdates(dbClient)
        Date.now = jest.fn(() => TestTimestamps.BORROW_ITEM)

        await itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "borrow", TestConstants.NOTES, TestConstants.RESERVATION_ID)

        const borrowUpdates = spy.mock.calls.map(c => c[0]).filter(p => p.ConditionExpression)
        expect(borrowUpdates).toHaveLength(1)
        expect(borrowUpdates[0]).toMatchObject({
            Key: { id: TestConstants.ITEM_ID },
            UpdateExpression: "SET #borrower = :borrower, #borrowTime = :borrowTime, #returnTime = :returnTime, #borrowGroupId = :borrowGroupId",
            ConditionExpression: "#borrower = :expected",
            ExpressionAttributeValues: {
                ":borrower": TestConstants.BORROWER,
                ":expected": "",
                ":borrowTime": TestTimestamps.BORROW_ITEM,
                ":returnTime": 0,
                ":borrowGroupId": TestConstants.RESERVATION_ID
            }
        })
        await expect(itemTable.get(TestConstants.ITEM_ID)).resolves.toMatchObject({
            borrower: TestConstants.BORROWER,
            borrowTime: TestTimestamps.BORROW_ITEM,
            returnTime: 0,
            borrowGroupId: TestConstants.RESERVATION_ID
        })
    })

    test('borrow without a group id does not set borrowGroupId', async () => {
        const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
        const itemTable: ItemTable = new ItemTable(dbClient)
        const spy = itemUpdates(dbClient)
        Date.now = jest.fn(() => TestTimestamps.BORROW_ITEM)

        await itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "borrow", TestConstants.NOTES)

        const params = spy.mock.calls.map(c => c[0]).find(p => p.ConditionExpression)
        expect(params.UpdateExpression).toBe("SET #borrower = :borrower, #borrowTime = :borrowTime, #returnTime = :returnTime")
        expect(params.ExpressionAttributeValues).not.toHaveProperty(":borrowGroupId")
    })

    test('return: one update that sets returnTime, clears the borrower and REMOVEs borrowGroupId', async () => {
        const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME_BORROWED)
        const itemTable: ItemTable = new ItemTable(dbClient)
        dbClient.getDB().items[TestConstants.ITEM_ID].borrowGroupId = TestConstants.RESERVATION_ID
        const spy = itemUpdates(dbClient)
        Date.now = jest.fn(() => TestTimestamps.RETURN_ITEM)

        await itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "return", TestConstants.NOTES)

        const params = spy.mock.calls.map(c => c[0]).filter(p => p.ConditionExpression)
        expect(params).toHaveLength(1)
        expect(params[0].UpdateExpression).toBe("SET #borrower = :borrower, #returnTime = :returnTime REMOVE #borrowGroupId")
        expect(params[0].ExpressionAttributeValues).toEqual({
            ":borrower": "",
            ":expected": TestConstants.BORROWER,
            ":returnTime": TestTimestamps.RETURN_ITEM
        })
        const entry = await itemTable.get(TestConstants.ITEM_ID)
        expect(entry).toMatchObject({ borrower: "", borrowTime: TestTimestamps.BORROW_ITEM, returnTime: TestTimestamps.RETURN_ITEM })
        expect(entry.borrowGroupId).toBeUndefined()
    })

    test('a borrower change between the read and the write fails with the usual message and writes nothing', async () => {
        const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
        const itemTable: ItemTable = new ItemTable(dbClient)
        const realGet = dbClient.get.bind(dbClient)
        let itemReads = 0
        // The first items read sees the unborrowed item; then a concurrent borrower takes it.
        jest.spyOn(dbClient, "get").mockImplementation((params: any) => {
            const isItemRead = params.TableName === ITEMS_TABLE
            const result = realGet(params)
            if (isItemRead && itemReads++ === 0) {
                return result.then((r: any) => {
                    const stale = { ...r, Item: { ...r.Item } }
                    dbClient.getDB().items[TestConstants.ITEM_ID].borrower = "someone else"
                    return stale
                })
            }
            return result
        })

        await expect(
            itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "borrow", TestConstants.NOTES)
        ).rejects.toThrow("Unable to borrow item: Item is currently being borrowed by 'someone else'.")
        expect(dbClient.getDB().items[TestConstants.ITEM_ID].borrower).toBe("someone else")
        expect(dbClient.getDB().items[TestConstants.ITEM_ID].borrowTime).toBe(0)
    })

    test('a non-condition error from the write propagates unchanged', async () => {
        const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
        const itemTable: ItemTable = new ItemTable(dbClient)
        jest.spyOn(dbClient, "update").mockRejectedValue(new Error("throughput exceeded"))

        await expect(
            itemTable.changeBorrower(TestConstants.ITEM_ID, TestConstants.BORROWER, "borrow", TestConstants.NOTES)
        ).rejects.toThrow("throughput exceeded")
    })
})
