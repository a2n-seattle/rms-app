/**
 * Retry helper for the integration test's API calls (issue GH-455). The alpha tables are provisioned at 1 RCU / 1 WCU,
 * so a burst of calls can get a 400 "provisioned throughput" error that has nothing to do with the code under test.
 * Only that one error is retried; every other status or error fails at once so real failures are never masked.
 */

/** Backoff before retry 1..4: 1s, 2s, 4s, 8s (jitter is added on top). */
export const THROTTLE_BACKOFF_MS = [1000, 2000, 4000, 8000]

const THROTTLE_ERROR = /provisioned throughput/i

/** True only for a 400 whose body's error text mentions the provisioned throughput limit. */
export function isThrottleResponse(status: number, body: unknown): boolean {
    if (status !== 400) return false
    const text = typeof body === "string" ? body : JSON.stringify(body ?? "")
    return THROTTLE_ERROR.test(text)
}

export interface ApiResult {
    status: number
    body: unknown
}

export interface RetryDeps {
    sleep: (ms: number) => Promise<void>
    jitter: () => number
    log: (message: string) => void
}

const defaultDeps: RetryDeps = {
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    jitter: () => Math.floor(Math.random() * 250),
    log: (message) => console.warn(message),
}

/**
 * Runs `attempt` and retries it (up to THROTTLE_BACKOFF_MS.length times) while it returns a throughput error.
 * Returns the last result; the caller decides what a non-200 means.
 */
export async function retryOnThrottle(
    route: string,
    attempt: () => Promise<ApiResult>,
    deps: Partial<RetryDeps> = {}
): Promise<ApiResult> {
    const d = { ...defaultDeps, ...deps }
    let result = await attempt()
    for (let retry = 0; retry < THROTTLE_BACKOFF_MS.length; retry++) {
        if (!isThrottleResponse(result.status, result.body)) return result
        const wait = THROTTLE_BACKOFF_MS[retry] + d.jitter()
        d.log(`${route}: provisioned throughput exceeded, retry ${retry + 1}/${THROTTLE_BACKOFF_MS.length} in ${wait}ms`)
        await d.sleep(wait)
        result = await attempt()
    }
    return result
}
