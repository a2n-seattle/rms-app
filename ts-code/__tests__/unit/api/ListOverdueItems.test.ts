import { ListOverdueItems } from "../../../src/api/ListOverdueItems"
import { FETCH_WINDOW } from "../../../src/db/getUntilLimit"
import { DBSeed, TestConstants } from "../../../__dev__/db/DBTestConstants"
import { LocalDBClient } from "../../../__dev__/db/LocalDBClient"
import { ItemsSchema } from "../../../src/db/Schemas"

const OVERDUE_ITEM: ItemsSchema = {
    id: TestConstants.ITEM_ID,
    familyId: TestConstants.ID,
    name: TestConstants.ITEM_ID,
    notes: TestConstants.NOTES,
    borrower: TestConstants.BORROWER,
    borrowTime: 1000000000010,
    returnTime: 0,
    history: ["1000000000010-123"],
    schedule: ["123-12345"]
}

test('will list items overdue for a borrower when they exist', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_BORROWED_OVERDUE)
    const api: ListOverdueItems = new ListOverdueItems(dbClient)

    await expect(api.execute({ borrower: TestConstants.BORROWER })).resolves.toEqual({
        items: [OVERDUE_ITEM],
        nextPageToken: undefined
    })
})

test('will not list borrowed items whose schedule is not yet overdue', async () => {
    // TWO_NAMES_ONE_BATCH_BORROWED has borrowed items with no linked
    // schedule entries at all, so nothing can be overdue.
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_BORROWED)
    const api: ListOverdueItems = new ListOverdueItems(dbClient)

    await expect(api.execute({ borrower: TestConstants.BORROWER })).resolves.toEqual({
        items: [],
        nextPageToken: undefined
    })
})

test('will return no items when borrower does not match', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_BORROWED_OVERDUE)
    const api: ListOverdueItems = new ListOverdueItems(dbClient)

    await expect(api.execute({ borrower: TestConstants.BORROWER_2 })).resolves.toEqual({
        items: [],
        nextPageToken: undefined
    })
})

test('will fail when borrower is missing', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_BORROWED_OVERDUE)
    const api: ListOverdueItems = new ListOverdueItems(dbClient)

    await expect(api.execute({})).rejects.toThrow("Missing required field 'borrower'")
})

test('will loop past non-overdue items within the borrower\'s own borrowed list until `limit` overdue matches are found (regression, GH-357)', async () => {
    const seed: any = {
        main: {},
        items: {
            "a-not-overdue": { id: "a-not-overdue", familyId: "f", name: "a-not-overdue", notes: "", borrower: TestConstants.BORROWER, borrowTime: 0, returnTime: 0, history: [], schedule: [] },
            "b-not-overdue": { id: "b-not-overdue", familyId: "f", name: "b-not-overdue", notes: "", borrower: TestConstants.BORROWER, borrowTime: 0, returnTime: 0, history: [], schedule: [] },
            "z-overdue": { id: "z-overdue", familyId: "f", name: "z-overdue", notes: "", borrower: TestConstants.BORROWER, borrowTime: 0, returnTime: 0, history: [], schedule: ["sched-1"] }
        },
        batch: {}, tags: {},
        history: {},
        schedule: {
            "sched-1": { id: "sched-1", borrower: TestConstants.BORROWER, itemIds: ["z-overdue"], startTime: 0, endTime: 1 }
        },
        transactions: {},
        user: {
            [TestConstants.BORROWER]: {
                id: TestConstants.BORROWER, owned: [], reserved: [],
                borrowed: ["a-not-overdue", "b-not-overdue", "z-overdue"], history: []
            }
        }
    }
    const dbClient: LocalDBClient = new LocalDBClient(seed)
    const api: ListOverdueItems = new ListOverdueItems(dbClient)

    await expect(api.execute({ borrower: TestConstants.BORROWER, limit: 1 })).resolves.toEqual({
        items: [seed.items["z-overdue"]],
        nextPageToken: undefined
    })
})

test('will return no items when the borrower has no UserTable row yet', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.EMPTY)
    const api: ListOverdueItems = new ListOverdueItems(dbClient)

    await expect(api.execute({ borrower: TestConstants.BORROWER })).resolves.toEqual({
        items: [],
        nextPageToken: undefined
    })
})

test('will read an item\'s schedules one bounded window at a time, not a fan-out over every one (GH-405, windowed in GH-412)', async () => {
    const overdue = { id: "sched-a", borrower: TestConstants.BORROWER, itemIds: ["item-1"], startTime: 0, endTime: 1 }
    const seed: any = {
        main: {},
        items: {
            "item-1": { id: "item-1", familyId: "f", name: "item-1", notes: "", borrower: TestConstants.BORROWER, borrowTime: 0, returnTime: 0, history: [], schedule: ["sched-a", "sched-b", "sched-c", "sched-d"] }
        },
        batch: {}, tags: {}, history: {},
        schedule: {
            "sched-a": overdue,
            "sched-b": { ...overdue, id: "sched-b" },
            "sched-c": { ...overdue, id: "sched-c" },
            "sched-d": { ...overdue, id: "sched-d" }
        },
        transactions: {},
        user: { [TestConstants.BORROWER]: { id: TestConstants.BORROWER, owned: [], reserved: [], borrowed: ["item-1"], history: [] } }
    }
    const dbClient: LocalDBClient = new LocalDBClient(seed)
    const getSpy = jest.spyOn(dbClient, "get")
    const api: ListOverdueItems = new ListOverdueItems(dbClient)

    const result = await api.execute({ borrower: TestConstants.BORROWER })

    expect(result.items.map((i) => i.id)).toEqual(["item-1"])
    // user row + the item + the first window of schedules (all 4 fit in one FETCH_WINDOW here). The
    // important bound is that a longer list stops after the window containing the first overdue
    // schedule (see 'long schedule arrays' below), not that each read is strictly serial.
    expect(getSpy).toHaveBeenCalledTimes(2 + 4)
})

test('will treat an item as not overdue when none of its schedules have ended, reading each schedule once (GH-405)', async () => {
    const future = Date.now() + 10 * 24 * 3600 * 1000
    const seed: any = {
        main: {},
        items: {
            "item-1": { id: "item-1", familyId: "f", name: "item-1", notes: "", borrower: TestConstants.BORROWER, borrowTime: 0, returnTime: 0, history: [], schedule: ["sched-a", "sched-b"] }
        },
        batch: {}, tags: {}, history: {},
        schedule: {
            "sched-a": { id: "sched-a", borrower: TestConstants.BORROWER, itemIds: ["item-1"], startTime: 0, endTime: future },
            "sched-b": { id: "sched-b", borrower: TestConstants.BORROWER, itemIds: ["item-1"], startTime: 0, endTime: future }
        },
        transactions: {},
        user: { [TestConstants.BORROWER]: { id: TestConstants.BORROWER, owned: [], reserved: [], borrowed: ["item-1"], history: [] } }
    }
    const dbClient: LocalDBClient = new LocalDBClient(seed)
    const getSpy = jest.spyOn(dbClient, "get")
    const api: ListOverdueItems = new ListOverdueItems(dbClient)

    await expect(api.execute({ borrower: TestConstants.BORROWER })).resolves.toEqual({ items: [], nextPageToken: undefined })
    expect(getSpy).toHaveBeenCalledTimes(4)
})

describe('long schedule arrays (GH-412)', () => {
    function longScheduleSeed(overdueIndex: number | undefined, count: number): any {
        const schedule: Record<string, any> = {}
        const ids: string[] = []
        for (let i = 0; i < count; i++) {
            const id = `s${i}`
            ids.push(id)
            // far-future end times are not overdue; only `overdueIndex` ended in the past
            schedule[id] = {
                id, borrower: TestConstants.BORROWER, itemIds: ["chair"],
                startTime: 0, endTime: i === overdueIndex ? 1 : 32503680000000
            }
        }
        return {
            main: {}, batch: {}, tags: {}, history: {}, transactions: {},
            items: {
                chair: { id: "chair", familyId: "f", name: "chair", notes: "", borrower: TestConstants.BORROWER, borrowTime: 0, returnTime: 0, history: [], schedule: ids }
            },
            schedule,
            user: { [TestConstants.BORROWER]: { id: TestConstants.BORROWER, owned: [], reserved: [], borrowed: ["chair"], history: [] } }
        }
    }

    test('finds an overdue schedule that sits beyond the first window of a 100-entry schedule list', async () => {
        const api = new ListOverdueItems(new LocalDBClient(longScheduleSeed(95, 100)))

        const result = await api.execute({ borrower: TestConstants.BORROWER })

        expect(result.items.map((i) => i.id)).toEqual(["chair"])
    })

    test('does not list an item when none of its 100 schedules is overdue', async () => {
        const api = new ListOverdueItems(new LocalDBClient(longScheduleSeed(undefined, 100)))

        await expect(api.execute({ borrower: TestConstants.BORROWER })).resolves.toEqual({ items: [], nextPageToken: undefined })
    })

    test('stops reading further windows once a window contains an overdue schedule', async () => {
        const dbClient = new LocalDBClient(longScheduleSeed(2, 100))
        const getSpy = jest.spyOn(dbClient, 'get')
        const api = new ListOverdueItems(dbClient)

        await api.execute({ borrower: TestConstants.BORROWER })

        const scheduleReads = getSpy.mock.calls.filter(([params]) => (params.Key as any).id?.startsWith('s')).length
        expect(scheduleReads).toBe(FETCH_WINDOW) // first window only, not all 100
    })
})
