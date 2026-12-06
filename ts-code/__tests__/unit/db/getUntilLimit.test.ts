import { getUntilLimit, FETCH_WINDOW } from "../../../src/db/getUntilLimit"
import { encodePageToken } from "../../../src/db/PageToken"

interface Widget {
    id: string
}

function widgetStore(ids: string[]): (id: string) => Promise<Widget | undefined> {
    const present = new Set(ids)
    return (id: string) => Promise.resolve(present.has(id) ? { id } : undefined)
}

test('returns all items when fewer ids exist than the limit', async () => {
    const getById = widgetStore(["a", "b"])

    await expect(getUntilLimit(["a", "b"], getById, 5)).resolves.toEqual({
        items: [{ id: "a" }, { id: "b" }],
        nextPageToken: undefined
    })
})

test('loops past predicate non-matches within the id list until `limit` real matches are found', async () => {
    const getById = widgetStore(["a", "b", "c", "d"])

    await expect(
        getUntilLimit(["a", "b", "c", "d"], getById, 2, undefined, (item) => item.id !== "a" && item.id !== "c")
    ).resolves.toEqual({
        items: [{ id: "b" }, { id: "d" }],
        nextPageToken: undefined
    })
})

test('returns a nextPageToken when more ids remain, and resumes from it on the next call', async () => {
    const getById = widgetStore(["a", "b", "c"])

    const page1 = await getUntilLimit(["a", "b", "c"], getById, 1)
    expect(page1.items).toEqual([{ id: "a" }])
    expect(page1.nextPageToken).toEqual(encodePageToken({ offset: 1 }))

    const page2 = await getUntilLimit(["a", "b", "c"], getById, 1, page1.nextPageToken)
    expect(page2.items).toEqual([{ id: "b" }])
    expect(page2.nextPageToken).toEqual(encodePageToken({ offset: 2 }))

    const page3 = await getUntilLimit(["a", "b", "c"], getById, 1, page2.nextPageToken)
    expect(page3).toEqual({ items: [{ id: "c" }], nextPageToken: undefined })
})

test('returns no items and no nextPageToken when the id list is empty', async () => {
    await expect(getUntilLimit([], widgetStore([]), 5)).resolves.toEqual({ items: [], nextPageToken: undefined })
})

test('skips a stale id whose row no longer exists rather than surfacing a hole', async () => {
    const getById = widgetStore(["a", "c"]) // "b" is stale -- present in the id list, absent from the store

    await expect(getUntilLimit(["a", "b", "c"], getById, 5)).resolves.toEqual({
        items: [{ id: "a" }, { id: "c" }],
        nextPageToken: undefined
    })
})

// ---- GH-412: rows are fetched in concurrent windows, but results must be unchanged ----

function idList(n: number): string[] {
    return Array.from({ length: n }, (_, i) => `id${i}`)
}

test('fetches FETCH_WINDOW ids concurrently, not one at a time and not all at once', async () => {
    const ids = idList(191)
    let inFlight = 0
    let maxInFlight = 0
    const getById = async (id: string): Promise<Widget> => {
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        await new Promise((resolve) => setTimeout(resolve, 1))
        inFlight--
        return { id }
    }

    const result = await getUntilLimit(ids, getById, 1000)

    expect(result.items).toHaveLength(191)
    expect(maxInFlight).toBe(FETCH_WINDOW)
})

test('keeps id order and the limit when the limit is reached mid-window', async () => {
    const ids = idList(30)

    const result = await getUntilLimit(ids, widgetStore(ids), 13)

    expect(result.items.map((w) => w.id)).toEqual(ids.slice(0, 13))
    // next page starts at the first id NOT consumed (13), not at the end of the fetched window (20)
    expect(result.nextPageToken).toEqual(encodePageToken({ offset: 13 }))
})

test('pages across window boundaries without skipping or repeating ids', async () => {
    const ids = idList(57)
    const getById = widgetStore(ids)
    const seen: string[] = []

    let token: string | undefined = undefined
    let pages = 0
    do {
        const page: { items: Widget[], nextPageToken?: string } = await getUntilLimit(ids, getById, 8, token)
        seen.push(...page.items.map((w) => w.id))
        token = page.nextPageToken
        pages++
    } while (token)

    expect(seen).toEqual(ids)
    expect(pages).toBe(Math.ceil(57 / 8))
})

test('applies an async predicate in id order and only to rows that exist, across windows', async () => {
    const ids = idList(40)
    const present = ids.filter((id) => id !== "id3" && id !== "id25") // two stale ids
    const evaluated: string[] = []

    const result = await getUntilLimit(ids, widgetStore(present), 5, undefined, async (w) => {
        evaluated.push(w.id)
        return Number(w.id.slice(2)) % 7 === 0
    })

    expect(result.items.map((w) => w.id)).toEqual(["id0", "id7", "id14", "id21", "id28"])
    // predicate runs sequentially in order, stops once the limit is met, and never sees stale ids
    expect(evaluated).toEqual(present.slice(0, present.indexOf("id28") + 1))
    expect(result.nextPageToken).toEqual(encodePageToken({ offset: 29 }))
})

test('returns every match and no token when 191 ids are walked to the end', async () => {
    const ids = idList(191)
    const result = await getUntilLimit(ids, widgetStore(ids), 1000, undefined, (w) => Number(w.id.slice(2)) % 2 === 0)

    expect(result.items).toHaveLength(96)
    expect(result.nextPageToken).toBeUndefined()
})
