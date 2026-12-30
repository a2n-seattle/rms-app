import { resetFixtureState, RmsCall, selectStaleBatches, selectStaleFamilySubItems, sweepE2EData } from "./e2eReset"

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

describe("sweepE2EData selection", () => {
    const NOW = 2_000_000
    it("selects only stale, exactly-named batches", () => {
        const names = ["E2E Batch 1000", "E2E Batch 2000000", "E2E Batch 3000000", "E2E Batch x", "Real Batch 5", "E2E Batch 5 extra"]
        expect(selectStaleBatches(names.map((name) => ({ name })), NOW)).toEqual(["E2E Batch 1000"])
    })

    it("selects stale family sub-items and never the fixture item", () => {
        const families = [
            { name: "E2E CRUD Family 10", items: ["a", ITEM, "b"] },
            { name: "E2E CRUD Family 9999999", items: ["new"] },
            { name: "E2E Test Chair", items: ["c"] },
        ]
        expect(selectStaleFamilySubItems(families, NOW, ITEM)).toEqual(["a", "b"])
    })
})

describe("sweepE2EData", () => {
    it("deletes stale rows across pages and logs, not throws, on a failed delete", async () => {
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined)
        const calls: [string, object][] = []
        const call: RmsCall = async (path, input) => {
            calls.push([path, input])
            if (path === "list-batches") {
                return (input as { pageToken?: string }).pageToken
                    ? { items: [{ name: "E2E Batch 2" }] }
                    : { items: [{ name: "E2E Batch 1" }, { name: "Keep" }], nextPageToken: "t" }
            }
            if (path === "list-items") {
                return { items: [{ name: "E2E CRUD Family 3", items: ["s1", "s2"] }] }
            }
            if (path === "delete-batch" && (input as { name: string }).name === "E2E Batch 1") {
                throw new Error("throttled")
            }
            return "ok"
        }
        const summary = await sweepE2EData(call, ITEM, 1_000)
        expect(summary).toEqual({ batches: ["E2E Batch 2"], subItems: ["s1", "s2"], failed: ["delete-batch E2E Batch 1"] })
        expect(calls.filter(([p]) => p === "delete-item").map(([, i]) => i)).toEqual([{ id: "s1" }, { id: "s2" }])
        warn.mockRestore()
    })

    it("reports a failed list without throwing", async () => {
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined)
        const call: RmsCall = async () => {
            throw new Error("down")
        }
        const summary = await sweepE2EData(call, ITEM, 1_000)
        expect(summary.failed).toEqual(["list-batches", "list-items"])
        warn.mockRestore()
    })
})
