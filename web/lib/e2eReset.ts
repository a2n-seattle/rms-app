/**
 * Resets the e2e test user's state around the shared fixture item (RMS_TEST_ITEM_ID), GH-412.
 *
 * Every Playwright spec borrows/reserves the same single item as the same dedicated test user,
 * so one spec that fails mid-flow (or whose cleanup silently skipped a control) leaves the item
 * borrowed or reserved for every spec after it -- the strict-mode "resolved to N elements" and
 * "Return button never appears" failures. Running this before each spec makes each one start
 * from a clean slate regardless of how the previous one ended.
 *
 * `call` is injected (rather than importing callRmsApi) so this stays unit-testable and free of
 * the amplify_outputs.json import; e2e/reset.ts supplies the real, signed-in caller.
 */
export type RmsCall = (path: string, input: object) => Promise<unknown>

interface Page<T> {
    items: T[]
    nextPageToken?: string
}

async function collect<T>(call: RmsCall, path: string, borrower: string): Promise<T[]> {
    const all: T[] = []
    let pageToken: string | undefined
    do {
        const page = (await call(path, { borrower, pageToken })) as Page<T>
        all.push(...page.items)
        pageToken = page.nextPageToken
    } while (pageToken)
    return all
}

export interface ResetSummary {
    returned: string[]
    cancelled: string[]
}

export async function resetFixtureState(call: RmsCall, borrower: string, itemId: string): Promise<ResetSummary> {
    const borrowed = await collect<{ id: string }>(call, "list-my-borrowed-items", borrower)
    const toReturn = borrowed.map((item) => item.id).filter((id) => id === itemId)
    if (toReturn.length > 0) {
        await call("return-item", {
            ids: toReturn,
            borrower,
            notes: "e2e reset: returned item left borrowed by a previous spec",
        })
    }

    const reservations = await collect<{ id: string; itemIds: string[] }>(call, "list-reservations", borrower)
    const toCancel = reservations.filter((r) => r.itemIds.includes(itemId)).map((r) => r.id)
    for (const id of toCancel) {
        await call("delete-reservation", { id })
    }

    return { returned: toReturn, cancelled: toCancel }
}
