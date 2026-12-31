import { test as base, expect } from "@playwright/test"
import { resetE2EFixture } from "./reset"

/**
 * `test` with an automatic per-test reset of the shared fixture item (GH-412): each spec starts
 * with RMS_TEST_ITEM_ID returned and un-reserved no matter how the previous spec ended. Specs
 * import `test`/`expect` from here instead of "@playwright/test".
 */
export const test = base.extend<{ resetFixture: void }>({
    resetFixture: [
        async ({}, use) => {
            try {
                await resetE2EFixture()
            } catch (error) {
                console.warn("e2e fixture reset failed (continuing):", error)
            }
            await use()
            // Also after the spec: the last spec to reserve the fixture item otherwise leaves a
            // 24h reservation that blocks every borrow in the next run (GH-462).
            try {
                await resetE2EFixture()
            } catch (error) {
                console.warn("e2e fixture post-test reset failed (continuing):", error)
            }
        },
        { auto: true },
    ],
})

export { expect }
