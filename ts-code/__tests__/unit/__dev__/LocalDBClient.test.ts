import { LocalDBClient } from "../../../__dev__/db/LocalDBClient"
import { USER_TABLE } from "../../../src/db/Schemas"

function client(row: object) {
    return new LocalDBClient({
        main: {}, items: {}, batch: {}, tags: {}, history: {}, schedule: {}, transactions: {},
        user: { u: { id: "u", ...row } }
    } as any)
}

const update = (c: LocalDBClient, cond: string) => c.update({
    TableName: USER_TABLE,
    Key: { id: "u" },
    UpdateExpression: "SET #h = :list",
    ConditionExpression: cond,
    ExpressionAttributeNames: { "#h": "history", "#c": "historyChunks" },
    ExpressionAttributeValues: { ":list": ["z"], ":len": 2, ":n": 1 }
})

test("size() equal to the value passes and applies the update", async () => {
    const c = client({ history: ["a", "b"] })
    await update(c, "size(#h) = :len")
    expect((c.getDB() as any).user.u.history).toEqual(["z"])
})

test("size() of a different length fails with ConditionalCheckFailedException and changes nothing", async () => {
    const c = client({ history: ["a"] })
    await expect(update(c, "size(#h) = :len")).rejects.toMatchObject({ name: "ConditionalCheckFailedException" })
    expect((c.getDB() as any).user.u.history).toEqual(["a"])
})

test("compound AND with (attribute_not_exists OR equals)", async () => {
    const cond = "size(#h) = :len AND (attribute_not_exists(#c) OR #c = :n)"
    await expect(update(client({ history: ["a", "b"] }), cond)).resolves.toBeDefined()
    await expect(update(client({ history: ["a", "b"], historyChunks: 1 }), cond)).resolves.toBeDefined()
    await expect(update(client({ history: ["a", "b"], historyChunks: 2 }), cond)).rejects.toMatchObject({ name: "ConditionalCheckFailedException" })
    await expect(update(client({ history: ["a"], historyChunks: 1 }), cond)).rejects.toMatchObject({ name: "ConditionalCheckFailedException" })
})

test("an unsupported condition term still throws", async () => {
    await expect(update(client({ history: ["a", "b"] }), "contains(#h, :n)")).rejects.toThrow("Unsupported ConditionExpression")
})
