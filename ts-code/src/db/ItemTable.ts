import { MAIN_TABLE, ITEMS_TABLE, ItemsSchema, HistorySchema, HISTORY_TABLE, MainSchema } from "./Schemas";
import { HistoryChunks, ITEM_HISTORY_CAP } from "./HistoryChunks"
import { DBClient } from "../injection/db/DBClient"
import { MainTable } from "./MainTable"
import { DeleteCommandInput, GetCommandInput, GetCommandOutput, PutCommandInput, PutCommandOutput, UpdateCommandInput } from "@aws-sdk/lib-dynamodb"

export class ItemTable {
    private readonly client: DBClient
    private readonly mainTable: MainTable
    private readonly chunks: HistoryChunks

    public constructor(client: DBClient) {
        this.client = client
        this.mainTable = new MainTable(client)
        // item chunk rows live in the history table: ListItems scans the items table (GH-469)
        this.chunks = new HistoryChunks(client, ITEMS_TABLE, HISTORY_TABLE, ITEM_HISTORY_CAP)
    }

    /**
     * Adds item to inventory
     */
    public create(
        id: string,
        familyId: string,
        notes: string,
        name?: string
    ): Promise<PutCommandOutput> {
        return this.get(id)
            .then((entry: ItemsSchema) => {
                if (entry) {
                    throw Error(`RMS ID ${id} is not unique.`)
                } else {
                    const mainParams: UpdateCommandInput = {
                        TableName: MAIN_TABLE,
                        Key: {
                            "id": familyId
                        },
                        UpdateExpression: "SET #key = list_append(#key, :val)",
                        ExpressionAttributeNames: {
                            "#key": "items"
                        },
                        ExpressionAttributeValues: {
                            ":val": [id]
                        }
                    }

                    const item: ItemsSchema = {
                        id: id,
                        familyId: familyId,
                        name: name ?? id,
                        notes: notes,
                        borrower: "",
                        borrowTime: 0,
                        returnTime: 0,
                        history: [],
                        schedule: []
                    }

                    const indexParams: PutCommandInput = {
                        TableName: ITEMS_TABLE,
                        Item: item
                    }

                    return this.client.update(mainParams)
                        .then(() => this.client.put(indexParams))
                }
            })
    }

    /**
     * Delete Item if exists. Returns corresponding family id of item
     */
    public delete(
        id: string
    ): Promise<string> {
        return this.get(id)
            .then((entry: ItemsSchema) => {
                if (entry) {
                    const itemsParams: DeleteCommandInput = {
                        TableName: ITEMS_TABLE,
                        Key: {
                            "id": id
                        }
                    }

                    const getMainParams: GetCommandInput = {
                        TableName: MAIN_TABLE,
                        Key: {
                            "id": entry.familyId
                        }
                    }

                    return this.client.delete(itemsParams)
                        .then(() => this.client.get(getMainParams))
                        .then((output: GetCommandOutput) => {
                            const item: MainSchema = output.Item as MainSchema

                            if (item) {
                                const idx: number = item.items.indexOf(id)

                                if (idx < 0 || idx >= item.items.length) {
                                    throw Error(`Unable to find id ${id} in main`)
                                }

                                const updateMainParams: UpdateCommandInput = {
                                    TableName: MAIN_TABLE,
                                    Key: {
                                        "id": entry.familyId
                                    },
                                    UpdateExpression: `REMOVE #key[${idx}]`,
                                    ExpressionAttributeNames: {
                                        "#key": "items"
                                    }
                                }
                                return this.client.update(updateMainParams)
                            } else {
                                throw Error(`Unable to find item family ${entry.familyId}`)
                            }
                        }).then(() => entry.familyId)
                } else {
                    throw Error(`Item ${id} doesn't exist.`)
                }
            })
    }

    /**
     * Get item by id
     */
    public get(
        id: string,
        consistentRead: boolean = false
    ): Promise<ItemsSchema> {
        const params: GetCommandInput = {
            TableName: ITEMS_TABLE,
            Key: {
                "id": id
            },
            ...(consistentRead ? { ConsistentRead: true } : {})
        }
        return this.client.get(params)
            .then((output: GetCommandOutput) => output.Item as ItemsSchema)
    }

    /**
     * Update item attribute
     */
     public updateItem(
        id: string,
        key: "notes" | "name",
        val: string,
        expectedValue?: string
    ): Promise<GetCommandOutput> {
        const itemSearchParams: GetCommandInput = {
            TableName: ITEMS_TABLE,
            Key: {
                "id": id
            }
        }
        return this.client.get(itemSearchParams)
            .then((data: GetCommandOutput) => {
                if (data.Item) {
                    const entry: ItemsSchema = data.Item as ItemsSchema

                    if (expectedValue !== undefined && entry[key] !== expectedValue) {
                        throw Error(`'${key}' is currently '${entry[key]}', `
                            + `which isn't equal to the expected value of '${expectedValue}'.`)
                    } else {
                        const updateParams: UpdateCommandInput = {
                            TableName: ITEMS_TABLE,
                            Key: {
                                "id": id
                            },
                            UpdateExpression: "SET #key = :val",
                            ExpressionAttributeNames: {
                                "#key": key
                            },
                            ExpressionAttributeValues: {
                                ":val": val
                            }
                        }
                        return this.client.update(updateParams)
                    }
                } else {
                    throw Error(`Couldn't find item ${id} in the database.`)
                }
            })
    }

    /**
     * Special update function, specific for changing the borrower of a item.
     *
     * @param borrowGroupId On "borrow", the schedule id BorrowFromSchedule consumed to borrow
     *   this item (if any) -- recorded on the item so a later batched return can look up
     *   everything borrowed together. Cleared automatically on "return". Ignored (has no
     *   effect) when action is "return".
     * @param condition On "return", optional condition notes to record on the history entry
     *   (e.g. "cracked screen"). Ignored when action is "borrow".
     * @returns The generated history entry's id, so callers can also record it on UserTable's
     *   `history` list (see UserTable.addHistory) alongside their existing addBorrowed/
     *   removeBorrowed call.
     */
    public changeBorrower(
        id: string,
        borrower: string,
        action: "borrow" | "return",
        notes: string,
        borrowGroupId?: string,
        condition?: string
    ): Promise<string> {
        return this.updateBorrowStatus(id, borrower, action, borrowGroupId)
            .then(({ familyId, main, item }) =>
                this.createHistoryEntry(main?.name ?? familyId, id, borrower, action, notes, condition, item))
    }

    /**
     * Flips the borrower fields in ONE UpdateItem (the items table is provisioned at 1 WCU, so
     * the old three-to-four sequential field updates were the bulk of a borrow/return's
     * latency). The condition on the current borrower keeps the old guard: a concurrent change
     * between the read and the write fails instead of being overwritten. The family row (read
     * only, needed for the history entry's display name) is fetched alongside the write.
     */
    private updateBorrowStatus(
        id: string,
        borrower: string,
        action: "borrow" | "return",
        borrowGroupId?: string
    ): Promise<{ familyId: string, main: MainSchema, item: ItemsSchema }> {
        const expectedBorrower: string = (action === "borrow") ? "" : borrower
        const nextBorrower: string = (action === "borrow") ? borrower : ""

        const itemSearchParams: GetCommandInput = {
            TableName: ITEMS_TABLE,
            Key: {
                "id": id
            }
        }
        return this.client.get(itemSearchParams)
            .then((data: GetCommandOutput) => {
                if (!data.Item) {
                    throw Error(`Couldn't find item ${id} in the database.`)
                }

                const entry: ItemsSchema = data.Item as ItemsSchema
                this.assertExpectedBorrower(entry.borrower, expectedBorrower, action)

                const curEpochMs: number = Date.now()
                const names: { [k: string]: string } = { "#borrower": "borrower" }
                const values: { [k: string]: string | number } = { ":borrower": nextBorrower, ":expected": expectedBorrower }
                let setExpr: string = "#borrower = :borrower"
                let removeExpr: string = ""
                if (action === "borrow") {
                    names["#borrowTime"] = "borrowTime"
                    names["#returnTime"] = "returnTime"
                    values[":borrowTime"] = curEpochMs
                    values[":returnTime"] = 0
                    setExpr += ", #borrowTime = :borrowTime, #returnTime = :returnTime"
                    if (borrowGroupId) {
                        names["#borrowGroupId"] = "borrowGroupId"
                        values[":borrowGroupId"] = borrowGroupId
                        setExpr += ", #borrowGroupId = :borrowGroupId"
                    }
                } else {
                    names["#returnTime"] = "returnTime"
                    values[":returnTime"] = curEpochMs
                    setExpr += ", #returnTime = :returnTime"
                    names["#borrowGroupId"] = "borrowGroupId"
                    removeExpr = " REMOVE #borrowGroupId"
                }

                const updateParams: UpdateCommandInput = {
                    TableName: ITEMS_TABLE,
                    Key: {
                        "id": id
                    },
                    UpdateExpression: `SET ${setExpr}${removeExpr}`,
                    ConditionExpression: "#borrower = :expected",
                    ExpressionAttributeNames: names,
                    ExpressionAttributeValues: values
                }
                const write: Promise<any> = this.client.update(updateParams)
                    .catch((error: Error) => {
                        if (error?.name !== "ConditionalCheckFailedException") {
                            throw error
                        }
                        // Someone else changed the borrower after our read: report it the same
                        // way the pre-check does, using the borrower as it is now.
                        return this.client.get(itemSearchParams).then((fresh: GetCommandOutput) => {
                            if (!fresh.Item) {
                                throw Error(`Couldn't find item ${id} in the database.`)
                            }
                            this.assertExpectedBorrower((fresh.Item as ItemsSchema).borrower, expectedBorrower, action)
                            throw error
                        })
                    })
                return Promise.all([write, this.mainTable.get(entry.familyId)])
                    .then(([, main]: [any, MainSchema]) => ({ familyId: entry.familyId, main, item: entry }))
            })
    }

    private assertExpectedBorrower(
        actualBorrower: string,
        expectedBorrower: string,
        action: "borrow" | "return"
    ): void {
        if (actualBorrower !== expectedBorrower) {
            if (action === "borrow") {
                throw Error("Unable to borrow item: "
                    + `Item is currently being borrowed by '${actualBorrower}'.`)
            } else {
                throw Error("Unable to return item: "
                    + `Borrower in database is '${actualBorrower}', `
                    + `which isn't equal to the specified borrower of '${expectedBorrower}'.`)
            }
        }
    }

    /**
     * Create new entry in borrow/return history table. `name` is the item family's resolved
     * display name (not an id) so history entries stay human-readable. Returns the generated
     * history entry's id.
     */
     private createHistoryEntry(
        name: string,
        id: string,
        borrower: string,
        action: "borrow" | "return",
        notes: string,
        condition: string | undefined,
        row: ItemsSchema
    ): Promise<string> {
        const curEpochMs: number = Date.now()
        const key: string = `${curEpochMs}-${id}`
        const item: HistorySchema = {
            id: key,
            name: name,
            itemId: id,
            borrower: borrower,
            action: action,
            notes: notes,
            timestamp: curEpochMs,
            ...(action === "return" && condition ? { condition } : {})
        }
        const addHistoryParams: PutCommandInput = {
            TableName: HISTORY_TABLE,
            Item: item
        }

        return this.client.put(addHistoryParams)
            // the item row was read by updateBorrowStatus (history is untouched by the borrower flip);
            // rollover is conditional on its length, so a stale copy is re-read once, not trusted
            .then(() => this.chunks.append(id, row, key, () => this.get(id, true)))
            .then(() => key)
    }
}
