import { HistorySchema, UserSchema } from "../db/Schemas"
import { getUntilLimit } from "../db/getUntilLimit"
import { HistoryTable } from "../db/HistoryTable"
import { UserTable } from "../db/UserTable"
import { encodePageToken, decodePageToken } from "../db/PageToken"
import { DBClient } from "../injection/db/DBClient"
import { MetricsClient } from "../injection/metrics/MetricsClient"
import { emitAPIMetrics } from "../metrics/MetricsHelper"

const DEFAULT_PAGE_SIZE = 25

/**
 * Lists borrow/return history entries for a given borrower, sourced from UserTable.history
 * (a denormalized index maintained by BorrowItem/ReturnItem/BorrowFromSchedule via
 * ItemTable.changeBorrower) rather than a full HistoryTable Scan -- see GH-384. Read
 * newest-first (UserTable.history is append-only, so the array itself is oldest-first) so a
 * borrower with more history than one page holds still sees their most recent activity on
 * the default (no pageToken) page -- see GH-370.
 */
export class ListHistory {
    public static NAME: string = "list history"

    private readonly historyTable: HistoryTable
    private readonly userTable: UserTable
    private readonly metrics?: MetricsClient

    public constructor(client: DBClient, metrics?: MetricsClient) {
        this.historyTable = new HistoryTable(client)
        this.userTable = new UserTable(client)
        this.metrics = metrics
    }

    public execute(input: ListHistoryInput): Promise<ListHistoryResult> {
        return emitAPIMetrics(
            () => {
                return this.performAllFVAs(input)
                    .then(() => this.userTable.get(input.borrower))
                    .then((user) => this.page(input.borrower, user, input.limit ?? DEFAULT_PAGE_SIZE, input.pageToken))
            },
            ListHistory.NAME, this.metrics
        )
    }

    /**
     * Newest-first across the recent list (segment 0) and then the chunk rows from the newest
     * (`historyChunks`) down to 1 (GH-469). The page token is `{chunk, offset}` (a plain `{offset}`
     * token from before chunks means chunk 0). An id that sits in both the recent list and a chunk
     * (a rollover that failed between its two writes) is shown once, from the recent list.
     */
    private async page(
        borrower: string,
        user: UserSchema | undefined,
        limit: number,
        pageToken?: string
    ): Promise<ListHistoryResult> {
        const recent: string[] = user?.history ?? []
        const chunkCount: number = user?.historyChunks ?? 0
        const inRecent: Set<string> = new Set(recent)
        const truncated: boolean | undefined = chunkCount > 0 ? true : undefined
        const token: { chunk?: number, offset?: number } = pageToken ? decodePageToken(pageToken) : {}
        let chunk: number = Math.min(token.chunk ?? 0, chunkCount)
        let offset: number = token.offset ?? 0
        const items: HistorySchema[] = []

        // the segment after `n`, or undefined when `n` was the oldest
        const after = (n: number): number | undefined => n === 0 ? (chunkCount > 0 ? chunkCount : undefined) : (n > 1 ? n - 1 : undefined)
        const result = (next?: { chunk: number, offset: number }): ListHistoryResult => ({
            items,
            nextPageToken: next ? encodePageToken(next) : undefined,
            ...(truncated ? { truncated } : {})
        })

        for (;;) {
            let ids: string[]
            if (chunk === 0) {
                ids = [...recent].reverse()
            } else {
                const stored: string[] | undefined = await this.userTable.getHistoryChunk(borrower, chunk)
                if (!stored) {
                    // a missing chunk row: end this page short rather than fail; the token moves past it
                    const next: number | undefined = after(chunk)
                    return result(next === undefined ? undefined : { chunk: next, offset: 0 })
                }
                ids = stored.filter((id) => !inRecent.has(id)).reverse()
            }
            const res = await getUntilLimit<HistorySchema>(
                ids,
                (id) => this.historyTable.get(id),
                limit - items.length,
                offset > 0 ? encodePageToken({ offset }) : undefined
            )
            items.push(...res.items)
            if (res.nextPageToken) {
                return result({ chunk, offset: decodePageToken(res.nextPageToken).offset })
            }
            const next: number | undefined = after(chunk)
            if (next === undefined) {
                return result()
            }
            if (items.length >= limit) {
                return result({ chunk: next, offset: 0 })
            }
            chunk = next
            offset = 0
        }
    }

    private performAllFVAs(input: ListHistoryInput): Promise<void> {
        return new Promise((resolve, reject) => {
            if (input.borrower == undefined) {
                reject(new Error("Missing required field 'borrower'"))
            }
            resolve()
        })
    }
}

export interface ListHistoryInput {
    borrower?: string,
    limit?: number,
    pageToken?: string
}

export interface ListHistoryResult {
    items: HistorySchema[],
    nextPageToken?: string,
    /** True when older history sits in chunk rows beyond the recent list; omitted otherwise. */
    truncated?: boolean
}
