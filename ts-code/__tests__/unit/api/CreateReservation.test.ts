import { CreateReservation } from "../../../src/api/CreateReservation"
import { DBSeed, TestConstants, TestTimestamps } from "../../../__dev__/db/DBTestConstants"
import { LocalDBClient } from "../../../__dev__/db/LocalDBClient"
import { ScheduleTable } from "../../../src/db/ScheduleTable"
import { SCHEDULE_TABLE } from "../../../src/db/Schemas"
import { UserTable } from "../../../src/db/UserTable"

// The index is written first (GH-464), so a failed row write rolls the id back out of the index but
// leaves the borrower's (now empty) user entry behind.
function withEmptyReservedIndex(seed: any, borrower: string): any {
    return {
        ...seed,
        user: {
            ...seed.user,
            [borrower]: seed.user[borrower] ?? { id: borrower, owned: [], reserved: [], borrowed: [], history: [] }
        }
    }
}

test('will create reservation correctly when items exist and are available', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)

    // Mock ID
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID));

    await expect(
        api.execute({
            borrower: TestConstants.BORROWER,
            ids: [TestConstants.ITEM_ID, TestConstants.ITEM_ID_2],
            startTime: TestTimestamps.START_DATE,
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
        })
    ).resolves.toEqual(TestConstants.RESERVATION_ID)
    expect(dbClient.getDB()).toEqual(DBSeed.TWO_NAMES_ONE_BATCH_RESERVED)
})

test('will fail to create reservation when items already reserved', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_RESERVED)
    const api: CreateReservation = new CreateReservation(dbClient)

    // Mock ID
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID_2));

    await expect(
        api.execute({
            borrower: TestConstants.BORROWER_2,
            ids: [TestConstants.ITEM_ID, TestConstants.ITEM_ID_2],
            startTime: TestTimestamps.START_DATE,
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
        })
    ).rejects.toThrow(`Item ${TestConstants.ITEM_ID} is reserved starting ${TestTimestamps.START_DATE} and ending ${TestTimestamps.END_DATE}`)
    expect(dbClient.getDB()).toEqual(withEmptyReservedIndex(DBSeed.TWO_NAMES_ONE_BATCH_RESERVED, TestConstants.BORROWER_2))
})

test('will fail to create reservation when itemId is invalid', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)

    // Mock ID
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID));

    await expect(
        api.execute({
            borrower: TestConstants.BORROWER,
            ids: [TestConstants.ITEM_ID, TestConstants.BAD_REQUEST],
            startTime: TestTimestamps.START_DATE,
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
        })
    ).rejects.toThrow(`Unable to find itemId ${TestConstants.BAD_REQUEST}`)
    expect(dbClient.getDB()).toEqual(withEmptyReservedIndex(DBSeed.TWO_NAMES_ONE_BATCH, TestConstants.BORROWER))
})

test('will fail to create reservation when borrower not passed in', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)

    // Mock ID
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID));

    await expect(
        api.execute({
            ids: [TestConstants.ITEM_ID, TestConstants.ITEM_ID_2],
            startTime: TestTimestamps.START_DATE,
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
        })
    ).rejects.toThrow("Missing required field 'borrower'")
    expect(dbClient.getDB()).toEqual(DBSeed.TWO_NAMES_ONE_BATCH)
})

test('will fail to create reservation when startTime not passed in', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)
    
    // Mock ID
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID));

    await expect(
        api.execute({
            borrower: TestConstants.BORROWER,
            ids: [TestConstants.ITEM_ID, TestConstants.ITEM_ID_2],
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
        })
    ).rejects.toThrow("Missing required field 'startTime'")
    expect(dbClient.getDB()).toEqual(DBSeed.TWO_NAMES_ONE_BATCH)
})

test('will fail to create reservation when endTime not passed in', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)
    
    // Mock ID
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID));

    await expect(
        api.execute({
            borrower: TestConstants.BORROWER,
            ids: [TestConstants.ITEM_ID, TestConstants.ITEM_ID_2],
            startTime: TestTimestamps.START_DATE,
            notes: TestConstants.NOTES
        })
    ).rejects.toThrow("Missing required field 'endTime'")
    expect(dbClient.getDB()).toEqual(DBSeed.TWO_NAMES_ONE_BATCH)
})

test('will fail to create reservation when item ids are not passed in', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)

    // Mock ID
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID));

    await expect(
        api.execute({
            borrower: TestConstants.BORROWER,
            startTime: TestTimestamps.START_DATE,
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
        })
    ).rejects.toThrow("Missing required field 'ids'")
    expect(dbClient.getDB()).toEqual(DBSeed.TWO_NAMES_ONE_BATCH)
})

test('will fail to create reservation when duplicate item ids are passed in', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)

    // Mock ID
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID));

    await expect(
        api.execute({
            borrower: TestConstants.BORROWER,
            ids: [TestConstants.ITEM_ID, TestConstants.ITEM_ID],
            startTime: TestTimestamps.START_DATE,
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
        })
    ).rejects.toThrow("Duplicate itemIds were passed")
    expect(dbClient.getDB()).toEqual(withEmptyReservedIndex(DBSeed.TWO_NAMES_ONE_BATCH, TestConstants.BORROWER))
})

test('will fail to create reservation when startTime is in the range of another reservation', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_RESERVED)
    const api: CreateReservation = new CreateReservation(dbClient)

    // Mock ID
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID_2));

    await expect(
        api.execute({
            borrower: TestConstants.BORROWER_2,
            ids: [TestConstants.ITEM_ID, TestConstants.ITEM_ID_2],
            startTime: TestTimestamps.START_DATE_2,
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
        })
    ).rejects.toThrow(`Item ${TestConstants.ITEM_ID} is reserved starting ${TestTimestamps.START_DATE} and ending ${TestTimestamps.END_DATE}`)
    expect(dbClient.getDB()).toEqual(withEmptyReservedIndex(DBSeed.TWO_NAMES_ONE_BATCH_RESERVED, TestConstants.BORROWER_2))
})

test('will fail to create reservation when endTime is in the range of another reservation', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_RESERVED)
    const api: CreateReservation = new CreateReservation(dbClient)

    // Mock ID
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID_2));

    await expect(
        api.execute({
            borrower: TestConstants.BORROWER_2,
            ids: [TestConstants.ITEM_ID, TestConstants.ITEM_ID_2],
            startTime: TestTimestamps.START_DATE_3,
            endTime: TestTimestamps.END_DATE_2,
            notes: TestConstants.NOTES
            })
    ).rejects.toThrow(`Item ${TestConstants.ITEM_ID} is reserved starting ${TestTimestamps.START_DATE} and ending ${TestTimestamps.END_DATE}`)
    expect(dbClient.getDB()).toEqual(withEmptyReservedIndex(DBSeed.TWO_NAMES_ONE_BATCH_RESERVED, TestConstants.BORROWER_2))
})

test('will fail to create reservation when startTime format is wrong', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)

    // Mock ID
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID_2));

    await expect(
        api.execute({
            borrower: TestConstants.BORROWER_2,
            ids: [TestConstants.ITEM_ID, TestConstants.ITEM_ID_2],
            startTime: TestTimestamps.BAD_REQUEST,
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
            })
    ).rejects.toThrow(`Date format incorrect for 'startTime' ${TestTimestamps.BAD_REQUEST}`)
    expect(dbClient.getDB()).toEqual(DBSeed.TWO_NAMES_ONE_BATCH)
})

test('will fail to create reservation when endTime format is wrong', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)

    // Mock ID
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID_2));

    await expect(
        api.execute({
            borrower: TestConstants.BORROWER_2,
            ids: [TestConstants.ITEM_ID, TestConstants.ITEM_ID_2],
            startTime: TestTimestamps.START_DATE,
            endTime: TestTimestamps.BAD_REQUEST,
            notes: TestConstants.NOTES
            })
    ).rejects.toThrow(`Date format incorrect for 'endTime' ${TestTimestamps.BAD_REQUEST}`)
    expect(dbClient.getDB()).toEqual(DBSeed.TWO_NAMES_ONE_BATCH)
})



test('adds the id to the borrower index before writing the schedule row', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID))
    const addSpy = jest.spyOn(UserTable.prototype, "addReserved")
    const createSpy = jest.spyOn(ScheduleTable.prototype, "create")
    try {
        await api.execute({
            borrower: TestConstants.BORROWER,
            ids: [TestConstants.ITEM_ID],
            startTime: TestTimestamps.START_DATE,
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
        })
        expect(addSpy).toHaveBeenCalledWith(TestConstants.BORROWER, TestConstants.RESERVATION_ID)
        expect(addSpy.mock.invocationCallOrder[0]).toBeLessThan(createSpy.mock.invocationCallOrder[0])
    } finally {
        addSpy.mockRestore()
        createSpy.mockRestore()
    }
})

test('removes the id from the index and rethrows the original error when the row write fails', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID))
    const createSpy = jest.spyOn(ScheduleTable.prototype, "create").mockRejectedValue(new Error("row write failed"))
    try {
        await expect(api.execute({
            borrower: TestConstants.BORROWER,
            ids: [TestConstants.ITEM_ID],
            startTime: TestTimestamps.START_DATE,
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
        })).rejects.toThrow("row write failed")
        expect((dbClient.getDB() as any).user[TestConstants.BORROWER].reserved).toEqual([])
        expect((dbClient.getDB() as any).schedule[TestConstants.RESERVATION_ID]).toBeUndefined()
    } finally {
        createSpy.mockRestore()
    }
})

test('never masks the original error when the index rollback itself fails', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID))
    const createSpy = jest.spyOn(ScheduleTable.prototype, "create").mockRejectedValue(new Error("row write failed"))
    const removeSpy = jest.spyOn(UserTable.prototype, "removeReserved").mockRejectedValue(new Error("rollback failed"))
    try {
        await expect(api.execute({
            borrower: TestConstants.BORROWER,
            ids: [TestConstants.ITEM_ID],
            startTime: TestTimestamps.START_DATE,
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
        })).rejects.toThrow("row write failed")
        expect(removeSpy).toHaveBeenCalledWith(TestConstants.BORROWER, TestConstants.RESERVATION_ID)
    } finally {
        createSpy.mockRestore()
        removeSpy.mockRestore()
    }
})

test('keeps the id in the index when the failure came after the row was written', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH)
    const api: CreateReservation = new CreateReservation(dbClient)
    CreateReservation.prototype.getUniqueId = jest.fn(() => Promise.resolve(TestConstants.RESERVATION_ID))
    const createSpy = jest.spyOn(ScheduleTable.prototype, "create").mockImplementation(async function (this: ScheduleTable, id: string) {
        await (dbClient as any).put({ TableName: SCHEDULE_TABLE, Item: { id, borrower: TestConstants.BORROWER, itemIds: [], startTime: 0, endTime: 1 } })
        throw new Error("item update failed")
    })
    try {
        await expect(api.execute({
            borrower: TestConstants.BORROWER,
            ids: [TestConstants.ITEM_ID],
            startTime: TestTimestamps.START_DATE,
            endTime: TestTimestamps.END_DATE,
            notes: TestConstants.NOTES
        })).rejects.toThrow("item update failed")
        expect((dbClient.getDB() as any).user[TestConstants.BORROWER].reserved).toEqual([TestConstants.RESERVATION_ID])
    } finally {
        createSpy.mockRestore()
    }
})
