import { TagTable } from "../../../src/db/TagTable"
import { MainTable } from "../../../src/db/MainTable"
import { DBSeed, TestConstants } from "../../../__dev__/db/DBTestConstants"
import { LocalDBClient } from "../../../__dev__/db/LocalDBClient"

function setup(): { dbClient: LocalDBClient, mainTable: MainTable, tagTable: TagTable } {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.ONE_NAME)
    return { dbClient, mainTable: new MainTable(dbClient), tagTable: new TagTable(dbClient) }
}

// Clear the item's tags so the seed's own tags do not interfere.
async function untag(dbClient: LocalDBClient): Promise<void> {
    dbClient.getDB().main[TestConstants.ID].tags = []
    dbClient.getDB().tags = {}
}

test('will create a tag entry and add the tag to the item', async () => {
    const { dbClient, mainTable, tagTable } = setup()
    await untag(dbClient)

    await tagTable.create(TestConstants.ID, [TestConstants.TAG])

    await expect(tagTable.get(TestConstants.TAG)).resolves.toEqual({ id: TestConstants.TAG, val: [TestConstants.ID] })
    await expect(mainTable.get(TestConstants.ID)).resolves.toMatchObject({ tags: [TestConstants.TAG] })
})

test('will append a second item to an existing tag entry', async () => {
    const { dbClient, tagTable } = setup()
    await untag(dbClient)
    dbClient.getDB().main["other"] = { ...dbClient.getDB().main[TestConstants.ID], id: "other", tags: [] }

    await tagTable.create(TestConstants.ID, [TestConstants.TAG])
    await tagTable.create("other", [TestConstants.TAG])

    await expect(tagTable.get(TestConstants.TAG)).resolves.toEqual({ id: TestConstants.TAG, val: [TestConstants.ID, "other"] })
    expect(dbClient.getDB().main["other"].tags).toEqual([TestConstants.TAG])
})

test('will do nothing when the item already has the tag', async () => {
    const { dbClient, tagTable } = setup()
    await untag(dbClient)

    await tagTable.create(TestConstants.ID, [TestConstants.TAG])
    await tagTable.create(TestConstants.ID, [TestConstants.TAG])

    expect(dbClient.getDB().tags[TestConstants.TAG].val).toEqual([TestConstants.ID])
    expect(dbClient.getDB().main[TestConstants.ID].tags).toEqual([TestConstants.TAG])
})

test('will treat undefined tags as an empty list on create', async () => {
    const { dbClient, tagTable } = setup()
    await untag(dbClient)

    await expect(tagTable.create(TestConstants.ID, undefined)).resolves.toEqual([])
    expect(dbClient.getDB().tags).toEqual({})
})

test('will return undefined for an unknown tag from get and getConsistent', async () => {
    const { tagTable } = setup()

    await expect(tagTable.get("nope")).resolves.toBeUndefined()
    await expect(tagTable.getConsistent("nope")).resolves.toBeUndefined()
})

test('will getConsistent return the same entry as get', async () => {
    const { dbClient, tagTable } = setup()
    await untag(dbClient)
    await tagTable.create(TestConstants.ID, [TestConstants.TAG])

    await expect(tagTable.getConsistent(TestConstants.TAG)).resolves.toEqual({ id: TestConstants.TAG, val: [TestConstants.ID] })
})

test('will delete the whole tag entry when the item was its only member', async () => {
    const { dbClient, tagTable } = setup()
    await untag(dbClient)
    await tagTable.create(TestConstants.ID, [TestConstants.TAG])

    await tagTable.delete(TestConstants.ID, [TestConstants.TAG])

    await expect(tagTable.get(TestConstants.TAG)).resolves.toBeUndefined()
    expect(dbClient.getDB().main[TestConstants.ID].tags).toEqual([])
})

test('will delete only the given item from a shared tag entry', async () => {
    const { dbClient, tagTable } = setup()
    await untag(dbClient)
    dbClient.getDB().main["other"] = { ...dbClient.getDB().main[TestConstants.ID], id: "other", tags: [] }
    await tagTable.create(TestConstants.ID, [TestConstants.TAG])
    await tagTable.create("other", [TestConstants.TAG])

    await tagTable.delete(TestConstants.ID, [TestConstants.TAG])

    await expect(tagTable.get(TestConstants.TAG)).resolves.toEqual({ id: TestConstants.TAG, val: ["other"] })
    expect(dbClient.getDB().main[TestConstants.ID].tags).toEqual([])
    expect(dbClient.getDB().main["other"].tags).toEqual([TestConstants.TAG])
})

test('will ignore deleting a tag the item does not have', async () => {
    const { dbClient, tagTable } = setup()
    await untag(dbClient)
    await tagTable.create(TestConstants.ID, [TestConstants.TAG])

    await tagTable.delete(TestConstants.ID, [TestConstants.TAG_2])

    expect(dbClient.getDB().tags[TestConstants.TAG].val).toEqual([TestConstants.ID])
    expect(dbClient.getDB().main[TestConstants.ID].tags).toEqual([TestConstants.TAG])
})

test('will reject delete when the item family is missing from main', async () => {
    const { dbClient, tagTable } = setup()
    await untag(dbClient)
    dbClient.getDB().tags[TestConstants.TAG] = { id: TestConstants.TAG, val: ["ghost"] }

    await expect(tagTable.delete("ghost", [TestConstants.TAG])).rejects.toThrow("Unable to find item family ghost")
})

test('will reject delete when the main entry does not list the tag', async () => {
    const { dbClient, tagTable } = setup()
    await untag(dbClient)
    dbClient.getDB().tags[TestConstants.TAG] = { id: TestConstants.TAG, val: [TestConstants.ID] }

    await expect(tagTable.delete(TestConstants.ID, [TestConstants.TAG])).rejects.toThrow(`Unable to find id ${TestConstants.TAG} in main`)
})

test('will update tags by adding new ones and removing dropped ones', async () => {
    const { dbClient, mainTable, tagTable } = setup()
    await untag(dbClient)
    await tagTable.create(TestConstants.ID, [TestConstants.TAG])

    await tagTable.update(TestConstants.ID, [TestConstants.TAG_2])

    await expect(tagTable.get(TestConstants.TAG)).resolves.toBeUndefined()
    await expect(tagTable.get(TestConstants.TAG_2)).resolves.toEqual({ id: TestConstants.TAG_2, val: [TestConstants.ID] })
    await expect(mainTable.get(TestConstants.ID)).resolves.toMatchObject({ tags: [TestConstants.TAG_2] })
})

test('will leave an unchanged tag in place on update', async () => {
    const { dbClient, tagTable } = setup()
    await untag(dbClient)
    await tagTable.create(TestConstants.ID, [TestConstants.TAG])

    await tagTable.update(TestConstants.ID, [TestConstants.TAG])

    expect(dbClient.getDB().tags[TestConstants.TAG].val).toEqual([TestConstants.ID])
    expect(dbClient.getDB().main[TestConstants.ID].tags).toEqual([TestConstants.TAG])
})

test('will reject update for an unknown item', async () => {
    const { tagTable } = setup()

    await expect(tagTable.update("missing", [TestConstants.TAG])).rejects.toThrow("Could not find 'missing' in the database.")
})
