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

export interface ReservationRow {
    id: string
    itemIds: string[]
    borrower?: string
}

/**
 * Ids of the e2e user's reservations that include the fixture item. A row whose borrower is
 * present and is someone else's is never selected (the list is already per borrower; this is a
 * second guard so a wrong listing can never cancel another user's reservation).
 */
export function selectFixtureReservations(reservations: ReservationRow[], borrower: string, itemId: string): string[] {
    return reservations
        .filter((r) => r.itemIds.includes(itemId) && (r.borrower === undefined || r.borrower === borrower))
        .map((r) => r.id)
}

/** Reservation ids are `<creation epoch ms>-<item id>` (CreateReservation.getUniqueId). */
const RESERVATION_ID = /^(\d+)-/

/**
 * Stale e2e reservations for the sweep (GH-462): only rows made by the e2e user (`borrower`)
 * whose itemIds are exactly the fixture item, created before `now` (so a concurrently running
 * spec's own reservation is never matched). Anything else, including multi-item reservations
 * and other borrowers, is left alone.
 */
export function selectStaleFixtureReservations(
    reservations: ReservationRow[],
    borrower: string,
    fixtureItemId: string,
    now: number
): string[] {
    return reservations
        .filter((r) => r.borrower === borrower && r.itemIds.length === 1 && r.itemIds[0] === fixtureItemId)
        .filter((r) => {
            const match = RESERVATION_ID.exec(r.id)
            return match !== null && Number(match[1]) < now
        })
        .map((r) => r.id)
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

    const reservations = await collect<ReservationRow>(call, "list-reservations", borrower)
    const toCancel = selectFixtureReservations(reservations, borrower, itemId)
    for (const id of toCancel) {
        await call("delete-reservation", { id })
    }

    return { returned: toReturn, cancelled: toCancel }
}

/**
 * Best-effort sweep of leftovers the create/delete e2e specs (batch-crud, item-crud) leave on
 * `alpha` when they fail mid-flow (GH-458). 25 stale "E2E Batch <ts>" rows pushed the new
 * batch off the first /batches page, which is what failed batch-crud first.
 *
 * Only names of the exact form `E2E Batch <ms timestamp>` / `E2E CRUD Family <ms timestamp>`
 * older than `now` are selected, so a concurrently running spec's own rows and real data are
 * never matched. The fixture item (RMS_TEST_ITEM_ID) is never deleted.
 */
const BATCH_NAME = /^E2E Batch (\d+)$/
const FAMILY_NAME = /^E2E CRUD Family (\d+)$/

function isStale(name: string, pattern: RegExp, now: number): boolean {
    const match = pattern.exec(name)
    return match !== null && Number(match[1]) < now
}

export function selectStaleBatches(batches: { name: string }[], now: number): string[] {
    return batches.filter((b) => isStale(b.name, BATCH_NAME, now)).map((b) => b.name)
}

/** Sub-item ids of stale CRUD families; deleting every sub-item cascades to the family row. */
export function selectStaleFamilySubItems(
    families: { name: string; items: string[] }[],
    now: number,
    fixtureItemId: string
): string[] {
    return families
        .filter((f) => isStale(f.name, FAMILY_NAME, now))
        .flatMap((f) => f.items)
        .filter((id) => id !== fixtureItemId)
}

export interface SweepSummary {
    batches: string[]
    subItems: string[]
    reservations: string[]
    failed: string[]
}

async function collectAll<T>(call: RmsCall, path: string): Promise<T[]> {
    const all: T[] = []
    let pageToken: string | undefined
    do {
        const page = (await call(path, { pageToken })) as Page<T>
        all.push(...page.items)
        pageToken = page.nextPageToken
    } while (pageToken)
    return all
}

export async function sweepE2EData(
    call: RmsCall,
    fixtureItemId: string,
    now: number = Date.now(),
    borrower?: string
): Promise<SweepSummary> {
    const summary: SweepSummary = { batches: [], subItems: [], reservations: [], failed: [] }
    const attempt = async (label: string, path: string, input: object, done: string[], id: string) => {
        try {
            await call(path, input)
            done.push(id)
        } catch (error) {
            summary.failed.push(label)
            console.warn(`e2e sweep: ${label} failed:`, error)
        }
    }

    try {
        const batches = await collectAll<{ name: string }>(call, "list-batches")
        for (const name of selectStaleBatches(batches, now)) {
            await attempt(`delete-batch ${name}`, "delete-batch", { name }, summary.batches, name)
        }
    } catch (error) {
        summary.failed.push("list-batches")
        console.warn("e2e sweep: list-batches failed:", error)
    }

    try {
        const families = await collectAll<{ name: string; items: string[] }>(call, "list-items")
        for (const id of selectStaleFamilySubItems(families, now, fixtureItemId)) {
            await attempt(`delete-item ${id}`, "delete-item", { id }, summary.subItems, id)
        }
    } catch (error) {
        summary.failed.push("list-items")
        console.warn("e2e sweep: list-items failed:", error)
    }

    if (borrower) {
        try {
            const reservations = await collect<ReservationRow>(call, "list-reservations", borrower)
            for (const id of selectStaleFixtureReservations(reservations, borrower, fixtureItemId, now)) {
                await attempt(`delete-reservation ${id}`, "delete-reservation", { id }, summary.reservations, id)
            }
        } catch (error) {
            summary.failed.push("list-reservations")
            console.warn("e2e sweep: list-reservations failed:", error)
        }
    }

    return summary
}
