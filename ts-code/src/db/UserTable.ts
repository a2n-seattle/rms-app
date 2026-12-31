import { USER_TABLE, UserSchema } from "./Schemas"
import { HistoryChunks, USER_HISTORY_CAP } from "./HistoryChunks"
import { DBClient } from "../injection/db/DBClient"
import { GetCommandInput, GetCommandOutput, PutCommandInput, UpdateCommandInput } from "@aws-sdk/lib-dynamodb"

const MAX_REMOVE_ATTEMPTS: number = 5

type ListField = "owned" | "reserved" | "borrowed"

/**
 * Per-user index of owned/reserved/borrowed item/schedule ids, keyed by Cognito `sub`. Uses
 * the same list_append-based add/remove pattern (and the same non-atomic read-modify-write
 * caveat) already used by MainTable/BatchTable's list fields elsewhere in this codebase.
 */
export class UserTable {
    private readonly client: DBClient
    private readonly chunks: HistoryChunks

    public constructor(client: DBClient) {
        this.client = client
        this.chunks = new HistoryChunks(client, USER_TABLE, USER_TABLE, USER_HISTORY_CAP)
    }

    /**
     * Fetch a user's entry, creating an empty one if it doesn't exist yet.
     */
    public getOrCreate(id: string): Promise<UserSchema> {
        return this.get(id)
            .then((entry: UserSchema) => {
                if (entry) {
                    return entry
                }
                const item: UserSchema = { id, owned: [], reserved: [], borrowed: [], history: [] }
                const params: PutCommandInput = {
                    TableName: USER_TABLE,
                    Item: item
                }
                return this.client.put(params).then(() => item)
            })
    }

    public get(id: string, consistentRead: boolean = false): Promise<UserSchema> {
        const params: GetCommandInput = {
            TableName: USER_TABLE,
            Key: {
                "id": id
            },
            ...(consistentRead ? { ConsistentRead: true } : {})
        }
        return this.client.get(params)
            .then((output: GetCommandOutput) => output.Item as UserSchema)
    }

    public addOwned(id: string, mainId: string): Promise<any> {
        return this.addToList(id, "owned", mainId)
    }

    public removeOwned(id: string, mainId: string): Promise<any> {
        return this.removeFromList(id, "owned", mainId)
    }

    public addReserved(id: string, scheduleId: string): Promise<any> {
        return this.addToList(id, "reserved", scheduleId)
    }

    public removeReserved(id: string, scheduleId: string): Promise<any> {
        return this.removeFromList(id, "reserved", scheduleId)
    }

    public addBorrowed(id: string, itemId: string): Promise<any> {
        return this.addToList(id, "borrowed", itemId)
    }

    public removeBorrowed(id: string, itemId: string): Promise<any> {
        return this.removeFromList(id, "borrowed", itemId)
    }

    /** History is an append-only audit log -- no removeHistory counterpart. */
    public addHistory(id: string, historyId: string): Promise<any> {
        // GH-469: the recent list is capped; the oldest ids roll into chunk rows (see HistoryChunks)
        return this.getOrCreate(id)
            .then((entry: UserSchema) => this.chunks.append(id, entry, historyId, () => this.get(id, true)))
    }

    /** One older-history chunk (oldest first), or undefined when its row is missing. */
    public getHistoryChunk(id: string, n: number): Promise<string[] | undefined> {
        return this.chunks.readChunk(id, n)
    }

    private addToList(id: string, field: ListField, val: string): Promise<any> {
        return this.getOrCreate(id)
            .then((entry: UserSchema) => {
                // owned/reserved/borrowed are indexes of ids, not logs: a repeated add (e.g. a retried
                // borrow) must not leave a duplicate behind, since one removal only clears one copy
                // (GH-435). `history` is an append-only audit log, handled by addHistory.
                if ((entry[field] ?? []).includes(val)) {
                    return
                }
                // A row written before a list field existed (e.g. `history`, added with GH-384) has no such
                // attribute, and `list_append(#key, ...)` on a missing attribute fails with "The provided
                // expression refers to an attribute that does not exist in the item" -- after BorrowItem has
                // already changed the item. Initialise the list instead of appending to it.
                const exists: boolean = entry[field] !== undefined
                const params: UpdateCommandInput = {
                    TableName: USER_TABLE,
                    Key: {
                        "id": id
                    },
                    UpdateExpression: exists ? "SET #key = list_append(#key, :val)" : "SET #key = :val",
                    ExpressionAttributeNames: {
                        "#key": field
                    },
                    ExpressionAttributeValues: {
                        ":val": [val]
                    }
                }
                return this.client.update(params)
            })
    }

    /**
     * Removes every occurrence of `val` from the list (GH-435). Each removal is conditional on the
     * entry at the read index still being `val`: ReturnItem removes several ids concurrently, so an
     * index read a moment ago can already point at a different entry, and an unconditional
     * `REMOVE #key[idx]` would drop the wrong one and leave the real id behind. On a failed
     * condition we re-read and try again, a bounded number of times.
     */
    private async removeFromList(id: string, field: ListField, val: string): Promise<any> {
        let failures: number = 0
        for (;;) {
            // strongly consistent: a stale read after our own removal would look like a shifted index
            const entry: UserSchema = await this.get(id, true)
            const idx: number = (entry?.[field] ?? []).indexOf(val)
            if (idx < 0) {
                return undefined
            }
            const params: UpdateCommandInput = {
                TableName: USER_TABLE,
                Key: {
                    "id": id
                },
                UpdateExpression: `REMOVE #key[${idx}]`,
                ConditionExpression: `#key[${idx}] = :val`,
                ExpressionAttributeNames: {
                    "#key": field
                },
                ExpressionAttributeValues: {
                    ":val": val
                }
            }
            try {
                await this.client.update(params)
                // loop again: the id may appear more than once
            } catch (error) {
                if ((error as Error).name !== "ConditionalCheckFailedException" || ++failures >= MAX_REMOVE_ATTEMPTS) {
                    throw error
                }
            }
        }
    }
}
