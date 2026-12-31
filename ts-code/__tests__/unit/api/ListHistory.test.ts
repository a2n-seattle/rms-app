import { ListHistory } from "../../../src/api/ListHistory"
import { DBSeed, TestConstants } from "../../../__dev__/db/DBTestConstants"
import { LocalDBClient } from "../../../__dev__/db/LocalDBClient"
import { HistorySchema } from "../../../src/db/Schemas"

const HISTORY_ENTRY_1: HistorySchema = {
    id: "1000000000010-123",
    name: TestConstants.DISPLAYNAME,
    itemId: TestConstants.ITEM_ID,
    borrower: TestConstants.BORROWER,
    action: "borrow",
    notes: TestConstants.NOTES,
    timestamp: 1000000000010
}

const HISTORY_ENTRY_2: HistorySchema = {
    id: "1000000000010-12345",
    name: TestConstants.NAME_2,
    itemId: TestConstants.ITEM_ID_2,
    borrower: TestConstants.BORROWER,
    action: "borrow",
    notes: TestConstants.NOTES,
    timestamp: 1000000000010
}

test('will list history entries for a borrower newest-first when they exist', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_BORROWED)
    const api: ListHistory = new ListHistory(dbClient)

    // Seed's user.history is ["...-123", "...-12345"] (insertion/oldest-first order) --
    // ListHistory reverses it, so entry 2 (the later append) comes back first (GH-370).
    await expect(api.execute({ borrower: TestConstants.BORROWER })).resolves.toEqual({
        items: [HISTORY_ENTRY_2, HISTORY_ENTRY_1],
        nextPageToken: undefined
    })
})

test('will return no items when borrower does not match', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_BORROWED)
    const api: ListHistory = new ListHistory(dbClient)

    await expect(api.execute({ borrower: TestConstants.BORROWER_2 })).resolves.toEqual({
        items: [],
        nextPageToken: undefined
    })
})

test('will fail when borrower is missing', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_BORROWED)
    const api: ListHistory = new ListHistory(dbClient)

    await expect(api.execute({})).rejects.toThrow("Missing required field 'borrower'")
})

test('will return entries newest-first across a paginated cursor, driven by UserTable.history', async () => {
    const seed: any = {
        main: {}, items: {}, batch: {}, tags: {},
        history: {
            "a": { id: "a", name: "x", itemId: "x", borrower: TestConstants.BORROWER, action: "borrow", notes: "", timestamp: 1 },
            "b": { id: "b", name: "x", itemId: "x", borrower: TestConstants.BORROWER, action: "return", notes: "", timestamp: 2 }
        },
        schedule: {}, transactions: {},
        // "a" was recorded before "b" (insertion/oldest-first order, matching UserTable.addHistory's
        // list_append) -- ListHistory should reverse this so "b" (the newer entry) comes first.
        user: { [TestConstants.BORROWER]: { id: TestConstants.BORROWER, owned: [], reserved: [], borrowed: [], history: ["a", "b"] } }
    }
    const dbClient: LocalDBClient = new LocalDBClient(seed)
    const api: ListHistory = new ListHistory(dbClient)

    const page1 = await api.execute({ borrower: TestConstants.BORROWER, limit: 1 })
    expect(page1.items).toEqual([seed.history["b"]])
    expect(page1.nextPageToken).toBeDefined()

    await expect(api.execute({ borrower: TestConstants.BORROWER, limit: 1, pageToken: page1.nextPageToken })).resolves.toEqual({
        items: [seed.history["a"]],
        nextPageToken: undefined
    })
})

test('will surface the most recently recorded entry first even when more history exists than fits in one page (regression, GH-370)', async () => {
    const seed: any = {
        main: {}, items: {}, batch: {}, tags: {},
        history: {
            "oldest": { id: "oldest", name: "x", itemId: "x", borrower: TestConstants.BORROWER, action: "borrow", notes: "", timestamp: 1 },
            "middle": { id: "middle", name: "x", itemId: "x", borrower: TestConstants.BORROWER, action: "return", notes: "", timestamp: 2 },
            "newest": { id: "newest", name: "x", itemId: "x", borrower: TestConstants.BORROWER, action: "borrow", notes: "", timestamp: 3 }
        },
        schedule: {}, transactions: {},
        user: { [TestConstants.BORROWER]: { id: TestConstants.BORROWER, owned: [], reserved: [], borrowed: [], history: ["oldest", "middle", "newest"] } }
    }
    const dbClient: LocalDBClient = new LocalDBClient(seed)
    const api: ListHistory = new ListHistory(dbClient)

    await expect(api.execute({ borrower: TestConstants.BORROWER, limit: 3 })).resolves.toEqual({
        items: [seed.history["newest"], seed.history["middle"], seed.history["oldest"]],
        nextPageToken: undefined
    })
})

test('will return no items when the borrower has no UserTable row yet', async () => {
    const dbClient: LocalDBClient = new LocalDBClient(DBSeed.EMPTY)
    const api: ListHistory = new ListHistory(dbClient)

    await expect(api.execute({ borrower: TestConstants.BORROWER })).resolves.toEqual({
        items: [],
        nextPageToken: undefined
    })
})

// GH-469: chunked history. Entries e1..e12 oldest-first; e1-e4 in chunk 1, e5-e8 in chunk 2, e9-e12 recent.
function chunkedSeed(overrides: { chunks?: any, dropChunk2?: boolean, recent?: string[] } = {}): any {
    const entry = (n: number) => ({ id: `e${n}`, name: "x", itemId: "x", borrower: TestConstants.BORROWER, action: "borrow", notes: "", timestamp: n })
    const history: any = {}
    for (let n = 1; n <= 12; n++) { history[`e${n}`] = entry(n) }
    const user: any = {
        [TestConstants.BORROWER]: {
            id: TestConstants.BORROWER, owned: [], reserved: [], borrowed: [],
            history: overrides.recent ?? ["e9", "e10", "e11", "e12"], historyChunks: 2
        },
        [`${TestConstants.BORROWER}#history#1`]: { id: `${TestConstants.BORROWER}#history#1`, ids: ["e1", "e2", "e3", "e4"] },
        ...(overrides.dropChunk2 ? {} : { [`${TestConstants.BORROWER}#history#2`]: { id: `${TestConstants.BORROWER}#history#2`, ids: ["e5", "e6", "e7", "e8"] } })
    }
    return { main: {}, items: {}, batch: {}, tags: {}, history, schedule: {}, transactions: {}, user }
}

async function allPages(api: ListHistory, limit: number): Promise<string[][]> {
    const pages: string[][] = []
    let pageToken: string | undefined
    do {
        const r = await api.execute({ borrower: TestConstants.BORROWER, limit, pageToken })
        expect(r.truncated).toBe(true)
        pages.push(r.items.map((i) => i.id))
        pageToken = r.nextPageToken
    } while (pageToken)
    return pages
}

test('chunked history pages newest-first across the recent list and chunks with no gap or duplicate', async () => {
    const api = new ListHistory(new LocalDBClient(chunkedSeed()))
    // limit 3 straddles both boundaries (4 per segment)
    expect(await allPages(api, 3)).toEqual([["e12", "e11", "e10"], ["e9", "e8", "e7"], ["e6", "e5", "e4"], ["e3", "e2", "e1"]])
    // limit 4 ends exactly on every boundary
    expect(await allPages(new ListHistory(new LocalDBClient(chunkedSeed())), 4)).toEqual([["e12", "e11", "e10", "e9"], ["e8", "e7", "e6", "e5"], ["e4", "e3", "e2", "e1"]])
    // one big page
    expect(await allPages(new ListHistory(new LocalDBClient(chunkedSeed())), 50)).toEqual([["e12", "e11", "e10", "e9", "e8", "e7", "e6", "e5", "e4", "e3", "e2", "e1"]])
})

test('an id present in both the recent list and a chunk (failed rollover) shows once', async () => {
    const api = new ListHistory(new LocalDBClient(chunkedSeed({ recent: ["e8", "e9", "e10", "e11", "e12"] })))
    const pages = await allPages(api, 50)
    expect(pages[0]).toEqual(["e12", "e11", "e10", "e9", "e8", "e7", "e6", "e5", "e4", "e3", "e2", "e1"])
})

test('a missing chunk row gives a short page, not an error, and paging continues past it', async () => {
    const api = new ListHistory(new LocalDBClient(chunkedSeed({ dropChunk2: true })))
    const pages: string[][] = []
    let pageToken: string | undefined
    do {
        const r = await api.execute({ borrower: TestConstants.BORROWER, limit: 6, pageToken })
        pages.push(r.items.map((i) => i.id))
        pageToken = r.nextPageToken
    } while (pageToken)
    expect(pages).toEqual([["e12", "e11", "e10", "e9"], ["e4", "e3", "e2", "e1"]])
})

test('truncated is omitted when there are no chunks', async () => {
    const r = await new ListHistory(new LocalDBClient(DBSeed.TWO_NAMES_ONE_BATCH_BORROWED)).execute({ borrower: TestConstants.BORROWER })
    expect(r.truncated).toBeUndefined()
})

test('a pre-chunks {offset} page token still pages the recent list', async () => {
    const api = new ListHistory(new LocalDBClient(chunkedSeed()))
    const token = Buffer.from(JSON.stringify({ offset: 2 })).toString("base64")
    const r = await api.execute({ borrower: TestConstants.BORROWER, limit: 2, pageToken: token })
    expect(r.items.map((i) => i.id)).toEqual(["e10", "e9"])
    expect(JSON.parse(Buffer.from(r.nextPageToken!, "base64").toString())).toEqual({ chunk: 2, offset: 0 })
})
