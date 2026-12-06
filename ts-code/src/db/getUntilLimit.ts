import { encodePageToken, decodePageToken } from "./PageToken"

/**
 * Walks a bounded list of ids (e.g. UserTable's owned/reserved/borrowed/history arrays),
 * fetching each one and applying an optional predicate, collecting matches until `limit` is
 * reached or `ids` is exhausted -- the id-array equivalent of scanUntilLimit.ts's "loop until
 * N real matches" contract, so callers switching from a table Scan to this don't lose that
 * guarantee. A `getById` result of `undefined` (a stale array entry pointing at a
 * since-deleted row) is treated as no-match and skipped rather than surfaced as a hole.
 *
 * Rows are fetched FETCH_WINDOW at a time, concurrently (GH-412): one at a time made a user with
 * ~190 reserved ids cost ~190 sequential round trips (~6s). Results are still consumed in id
 * order and the predicate still runs one item at a time, so order, `limit`, stale-id skipping and
 * the page token (the offset of the first id not consumed) behave exactly as before; the only
 * difference is up to FETCH_WINDOW - 1 extra reads when `limit` is reached mid-window. The window
 * stays small on purpose: alpha's tables are 1 RCU and a burst of hundreds of reads is what
 * GH-405 removed.
 */
export const FETCH_WINDOW = 10

export async function getUntilLimit<T>(
    ids: string[],
    getById: (id: string) => Promise<T | undefined>,
    limit: number,
    pageToken?: string,
    predicate?: (item: T) => Promise<boolean> | boolean
): Promise<{ items: T[], nextPageToken?: string }> {
    const matches: T[] = []
    let offset: number = pageToken ? decodePageToken(pageToken).offset : 0

    while (matches.length < limit && offset < ids.length) {
        const fetched: (T | undefined)[] = await Promise.all(ids.slice(offset, offset + FETCH_WINDOW).map(getById))
        for (const item of fetched) {
            offset++
            if (item && (!predicate || await predicate(item))) {
                matches.push(item)
                if (matches.length >= limit) {
                    break
                }
            }
        }
    }

    return {
        items: matches,
        nextPageToken: offset < ids.length ? encodePageToken({ offset }) : undefined
    }
}
