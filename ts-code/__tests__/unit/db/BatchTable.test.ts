import { BatchTable } from "../../../src/db/BatchTable"
import { MainTable } from "../../../src/db/MainTable"
import { DBSeed, TestConstants } from "../../../__dev__/db/DBTestConstants"
import { MAIN_TABLE } from "../../../src/db/Schemas"
import { LocalDBClient } from "../../../__dev__/db/LocalDBClient"

beforeEach(() => {
    BatchTable.prototype["generateId"] = jest.fn(() => TestConstants.BATCH_ID)
})

test('will add batch name to the item type\'s Main entry, not the item itself', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
    const mainTable: MainTable = new MainTable(dbClient)
    const batchTable: BatchTable = new BatchTable(dbClient)

    await batchTable.create(TestConstants.BATCH, [TestConstants.ITEM_ID], [TestConstants.GROUP])

    await expect(mainTable.get(TestConstants.ID)).resolves.toMatchObject({
        batch: [TestConstants.BATCH]
    })
})

test('will remove batch name from the item type\'s Main entry on delete', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
    const mainTable: MainTable = new MainTable(dbClient)
    const batchTable: BatchTable = new BatchTable(dbClient)

    await batchTable.create(TestConstants.BATCH, [TestConstants.ITEM_ID], [TestConstants.GROUP])
    await batchTable.delete(TestConstants.BATCH)

    await expect(mainTable.get(TestConstants.ID)).resolves.toMatchObject({
        batch: []
    })
})

test('will find batch by name via get, and recreate with a new id', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
    const batchTable: BatchTable = new BatchTable(dbClient)

    await batchTable.create(TestConstants.BATCH, [TestConstants.ITEM_ID], [TestConstants.GROUP])
    await expect(batchTable.get(TestConstants.BATCH)).resolves.toMatchObject({ id: TestConstants.BATCH_ID })

    BatchTable.prototype["generateId"] = jest.fn(() => TestConstants.BATCH_ID_2)
    await batchTable.delete(TestConstants.BATCH)
    await batchTable.create(TestConstants.BATCH, [TestConstants.ITEM_ID], [TestConstants.GROUP])

    await expect(batchTable.get(TestConstants.BATCH)).resolves.toMatchObject({ id: TestConstants.BATCH_ID_2 })
})

// Regression (GH-403): a Main row written before `batch` existed has no such attribute, and
// DynamoDB rejects list_append on a missing attribute. create-batch failed against alpha for this.
async function seedMainWithoutBatch(): Promise<{ dbClient: LocalDBClient, mainTable: MainTable, batchTable: BatchTable }> {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
    const mainTable: MainTable = new MainTable(dbClient)
    const batchTable: BatchTable = new BatchTable(dbClient)
    const main: any = { ...(await mainTable.get(TestConstants.ID)) }
    delete main.batch
    await dbClient.put({ TableName: MAIN_TABLE, Item: main })
    return { dbClient, mainTable, batchTable }
}

test('will initialise the batch list on a Main entry that lacks it', async () => {
    const { mainTable, batchTable } = await seedMainWithoutBatch()
    await expect(mainTable.get(TestConstants.ID)).resolves.not.toHaveProperty('batch')

    await batchTable.create(TestConstants.BATCH, [TestConstants.ITEM_ID], [TestConstants.GROUP])

    await expect(mainTable.get(TestConstants.ID)).resolves.toMatchObject({
        batch: [TestConstants.BATCH]
    })
})

test('will use a plain SET (not list_append) when the Main entry lacks batch', async () => {
    const { dbClient, batchTable } = await seedMainWithoutBatch()
    const update = jest.spyOn(dbClient, 'update')

    await batchTable.create(TestConstants.BATCH, [TestConstants.ITEM_ID], [TestConstants.GROUP])

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ UpdateExpression: 'SET #key = :val' }))
})

test('will still append when the Main entry already has batch', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
    const update = jest.spyOn(dbClient, 'update')

    await new BatchTable(dbClient).create(TestConstants.BATCH, [TestConstants.ITEM_ID], [TestConstants.GROUP])

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ UpdateExpression: 'SET #key = list_append(#key, :val)' }))
})
