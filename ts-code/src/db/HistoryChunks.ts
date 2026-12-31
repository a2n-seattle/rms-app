import { DBClient } from "../injection/db/DBClient"
import { GetCommandOutput, UpdateCommandInput } from "@aws-sdk/lib-dynamodb"

/** Ids moved out of a recent list into one chunk row. */
export const CHUNK_SIZE: number = 50
/** Recent `history` list caps (GH-469): a row's write cost grows with its size, and alpha is 1 WCU. */
export const USER_HISTORY_CAP: number = 100
export const ITEM_HISTORY_CAP: number = 50

export interface RolloverResult {
    /** The oldest ids, oldest first, to store in chunk row number `chunkNumber`. */
    moved: string[]
    /** The list that stays on the owning row (not including the id being appended). */
    remaining: string[]
    /** Number of the new chunk row (1-based); also the owning row's new `historyChunks`. */
    chunkNumber: number
}

/**
 * Pure rule shared by UserTable and ItemTable: appending one id to `list` would push it past
 * `cap` -> the oldest CHUNK_SIZE ids move into a new chunk. `chunks` is the owning row's current
 * `historyChunks` (a missing counter counts as 0). Returns undefined when there is still room.
 */
export function rollover(list: string[], chunks: number | undefined, cap: number): RolloverResult | undefined {
    if (list.length + 1 <= cap) {
        return undefined
    }
    return {
        moved: list.slice(0, CHUNK_SIZE),
        remaining: list.slice(CHUNK_SIZE),
        chunkNumber: (chunks ?? 0) + 1
    }
}

export interface HistoryOwnerRow {
    history?: string[]
    historyChunks?: number
}

/**
 * Chunk rows hold older `history` ids (oldest first, never rewritten) for one owning row:
 * key `<ownerId>#history#<n>` in `chunkTable` (users: the user table; items: the history table,
 * because ListItems scans the items table). `ownerTable` is where the owning row lives.
 */
export class HistoryChunks {
    private readonly client: DBClient
    private readonly ownerTable: string
    private readonly chunkTable: string
    private readonly cap: number

    public constructor(client: DBClient, ownerTable: string, chunkTable: string, cap: number) {
        this.client = client
        this.ownerTable = ownerTable
        this.chunkTable = chunkTable
        this.cap = cap
    }

    public static key(ownerId: string, n: number): string {
        return `${ownerId}#history#${n}`
    }

    public writeChunk(ownerId: string, n: number, ids: string[]): Promise<any> {
        return this.client.put({ TableName: this.chunkTable, Item: { id: HistoryChunks.key(ownerId, n), ids } })
    }

    /** The ids of chunk `n`, or undefined when the row is missing. */
    public readChunk(ownerId: string, n: number): Promise<string[] | undefined> {
        return this.client.get({ TableName: this.chunkTable, Key: { id: HistoryChunks.key(ownerId, n) } })
            .then((out: GetCommandOutput) => out.Item?.ids as string[] | undefined)
    }

    /**
     * Appends `newId` to the owning row's `history`, rolling the oldest ids into a chunk first when
     * the list is full. `row` is the row the caller already read (no extra read on the common path);
     * `reread` is only used after a lost race, once. Writes the chunk row first, then the owning row
     * conditioned on the length and counter we read, so a failure between them leaves the ids in both
     * places (readers dedupe by id).
     */
    public async append(
        ownerId: string,
        row: HistoryOwnerRow,
        newId: string,
        reread: () => Promise<HistoryOwnerRow>
    ): Promise<void> {
        let current: HistoryOwnerRow = row
        for (let attempt = 0; ; attempt++) {
            const list: string[] | undefined = current.history
            const roll: RolloverResult | undefined = list ? rollover(list, current.historyChunks, this.cap) : undefined
            if (!roll) {
                await this.client.update(this.plainAppend(ownerId, list !== undefined, newId))
                return
            }
            await this.writeChunk(ownerId, roll.chunkNumber, roll.moved)
            try {
                await this.client.update({
                    TableName: this.ownerTable,
                    Key: { id: ownerId },
                    UpdateExpression: "SET #key = :list, #chunks = :chunks",
                    ConditionExpression: "size(#key) = :len AND (attribute_not_exists(#chunks) OR #chunks = :n)",
                    ExpressionAttributeNames: { "#key": "history", "#chunks": "historyChunks" },
                    ExpressionAttributeValues: {
                        ":list": [...roll.remaining, newId],
                        ":chunks": roll.chunkNumber,
                        ":len": list!.length,
                        ":n": roll.chunkNumber - 1
                    }
                })
                return
            } catch (error) {
                if ((error as Error).name !== "ConditionalCheckFailedException" || attempt >= 1) {
                    throw error
                }
                current = await reread()
            }
        }
    }

    private plainAppend(ownerId: string, exists: boolean, newId: string): UpdateCommandInput {
        // A row without the attribute (written before `history` existed) cannot list_append (GH-415).
        return {
            TableName: this.ownerTable,
            Key: { id: ownerId },
            UpdateExpression: exists ? "SET #key = list_append(#key, :val)" : "SET #key = :val",
            ExpressionAttributeNames: { "#key": "history" },
            ExpressionAttributeValues: { ":val": [newId] }
        }
    }
}
