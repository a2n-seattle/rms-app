import { resetFixtureState, RmsCall } from "./e2eReset"

const ITEM = "e2e-chair"
const USER = "user-sub"

function fakeCall(responses: Record<string, unknown[]>): { call: RmsCall; calls: [string, object][] } {
    const calls: [string, object][] = []
    const call: RmsCall = async (path, input) => {
        calls.push([path, input])
        const queue = responses[path] ?? []
        return queue.shift() ?? { items: [] }
    }
    return { call, calls }
}

describe("resetFixtureState", () => {
    it("does nothing when the fixture item is free and unreserved", async () => {
        const { call, calls } = fakeCall({})
        await expect(resetFixtureState(call, USER, ITEM)).resolves.toEqual({ returned: [], cancelled: [] })
        expect(calls.map(([path]) => path)).toEqual(["list-my-borrowed-items", "list-reservations"])
    })

    it("returns only the fixture item when borrowed, leaving the user's other items alone", async () => {
        const { call, calls } = fakeCall({
            "list-my-borrowed-items": [{ items: [{ id: "other" }, { id: ITEM }] }],
        })
        const summary = await resetFixtureState(call, USER, ITEM)
        expect(summary.returned).toEqual([ITEM])
        const ret = calls.find(([path]) => path === "return-item")!
        expect(ret[1]).toMatchObject({ ids: [ITEM], borrower: USER })
    })

    it("cancels reservations that include the fixture item, across pages, and skips others", async () => {
        const { call, calls } = fakeCall({
            "list-reservations": [
                { items: [{ id: "s1", itemIds: [ITEM] }, { id: "s2", itemIds: ["other"] }], nextPageToken: "p2" },
                { items: [{ id: "s3", itemIds: ["other", ITEM] }] },
            ],
        })
        const summary = await resetFixtureState(call, USER, ITEM)
        expect(summary.cancelled).toEqual(["s1", "s3"])
        expect(calls.filter(([path]) => path === "delete-reservation").map(([, input]) => input)).toEqual([
            { id: "s1" },
            { id: "s3" },
        ])
        expect(calls.filter(([path]) => path === "list-reservations")[1][1]).toMatchObject({ pageToken: "p2" })
    })

    it("propagates API errors so a broken reset fails loudly instead of hiding behind later specs", async () => {
        const call: RmsCall = async () => {
            throw new Error("boom")
        }
        await expect(resetFixtureState(call, USER, ITEM)).rejects.toThrow("boom")
    })
})
