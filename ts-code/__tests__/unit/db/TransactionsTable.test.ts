import { TransactionsTable } from "../../../src/db/TransactionsTable"
import { DBSeed } from "../../../__dev__/db/DBTestConstants"
import { LocalDBClient } from "../../../__dev__/db/LocalDBClient"

const NUMBER = "+15555550100"

function setup(): { dbClient: LocalDBClient, table: TransactionsTable } {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.EMPTY)
    return { dbClient, table: new TransactionsTable(dbClient) }
}

test('will create a transaction with the type and an empty scratch map', async () => {
    const { dbClient, table } = setup()

    await table.create(NUMBER, "borrow")

    expect(dbClient.getDB().transactions[NUMBER]).toEqual({ number: NUMBER, type: "borrow", scratch: {} })
})

test('will get a transaction by number', async () => {
    const { table } = setup()
    await table.create(NUMBER, "borrow")

    await expect(table.get(NUMBER)).resolves.toMatchObject({ Item: { number: NUMBER, type: "borrow", scratch: {} } })
})

test('will return no item for an unknown number', async () => {
    const { table } = setup()

    const output = await table.get("+15555550199")

    expect(output.Item).toBeUndefined()
})

test('will set scratch keys without overwriting other keys', async () => {
    const { dbClient, table } = setup()
    await table.create(NUMBER, "borrow")

    await table.appendToScratch(NUMBER, "name", "Camera")
    await table.appendToScratch(NUMBER, "count", 2)

    expect(dbClient.getDB().transactions[NUMBER].scratch).toEqual({ name: "Camera", count: 2 })
})

test('will replace the value when the same scratch key is written twice', async () => {
    const { dbClient, table } = setup()
    await table.create(NUMBER, "borrow")

    await table.appendToScratch(NUMBER, "name", "Camera")
    await table.appendToScratch(NUMBER, "name", "Tripod")

    expect(dbClient.getDB().transactions[NUMBER].scratch).toEqual({ name: "Tripod" })
})

test('will delete only the given number', async () => {
    const { dbClient, table } = setup()
    await table.create(NUMBER, "borrow")
    await table.create("+15555550101", "return")

    await table.delete(NUMBER)

    expect(Object.keys(dbClient.getDB().transactions)).toEqual(["+15555550101"])
})

test('will not fail when deleting an unknown number', async () => {
    const { dbClient, table } = setup()

    await expect(table.delete(NUMBER)).resolves.toBeDefined()
    expect(dbClient.getDB().transactions).toEqual({})
})
