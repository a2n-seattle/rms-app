import { THROTTLE_BACKOFF_MS, isThrottleResponse, retryOnThrottle, ApiResult } from "../../../__dev__/integ/RetryOnThrottle"

const throttled: ApiResult = { status: 400, body: { error: "The level of configured provisioned throughput for the table was exceeded." } }
const ok: ApiResult = { status: 200, body: "done" }

function deps() {
    const sleeps: number[] = []
    const logs: string[] = []
    return { sleeps, logs, d: { sleep: async (ms: number) => { sleeps.push(ms) }, jitter: () => 7, log: (m: string) => { logs.push(m) } } }
}

describe("isThrottleResponse", () => {
    it("is true only for a 400 with a provisioned throughput error", () => {
        expect(isThrottleResponse(400, throttled.body)).toBe(true)
        expect(isThrottleResponse(400, "Provisioned Throughput exceeded")).toBe(true)
        expect(isThrottleResponse(500, throttled.body)).toBe(false)
        expect(isThrottleResponse(400, { error: "Item not found" })).toBe(false)
        expect(isThrottleResponse(400, undefined)).toBe(false)
    })
})

describe("retryOnThrottle", () => {
    it("backs off 1s/2s/4s/8s then succeeds", async () => {
        const { sleeps, logs, d } = deps()
        const attempt = jest.fn()
            .mockResolvedValueOnce(throttled).mockResolvedValueOnce(throttled)
            .mockResolvedValueOnce(throttled).mockResolvedValueOnce(throttled)
            .mockResolvedValueOnce(ok)
        expect(await retryOnThrottle("add-item", attempt, d)).toEqual(ok)
        expect(attempt).toHaveBeenCalledTimes(5)
        expect(sleeps).toEqual([1007, 2007, 4007, 8007])
        expect(logs).toHaveLength(4)
        expect(logs[0]).toContain("add-item")
    })

    it("does not retry a success or a non-throttle error", async () => {
        const { sleeps, d } = deps()
        const bad: ApiResult = { status: 400, body: { error: "Item not found" } }
        const attempt = jest.fn().mockResolvedValue(bad)
        expect(await retryOnThrottle("x", attempt, d)).toEqual(bad)
        expect(attempt).toHaveBeenCalledTimes(1)
        expect(sleeps).toEqual([])
    })

    it("gives up after the limit and returns the last throttle result", async () => {
        const { sleeps, d } = deps()
        const attempt = jest.fn().mockResolvedValue(throttled)
        expect(await retryOnThrottle("x", attempt, d)).toEqual(throttled)
        expect(attempt).toHaveBeenCalledTimes(1 + THROTTLE_BACKOFF_MS.length)
        expect(sleeps).toHaveLength(4)
    })

    it("works with the default sleep/jitter/log", async () => {
        jest.useFakeTimers()
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined)
        const attempt = jest.fn().mockResolvedValueOnce(throttled).mockResolvedValueOnce(ok)
        const p = retryOnThrottle("x", attempt)
        await jest.advanceTimersByTimeAsync(2000)
        expect(await p).toEqual(ok)
        expect(warn).toHaveBeenCalledTimes(1)
        warn.mockRestore()
        jest.useRealTimers()
    })
})
