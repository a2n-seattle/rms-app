import { test, expect } from "./fixtures"
import { waitVisible, WRITE_WAIT_MS } from "./cleanup"

/**
 * Borrowed-tab checkbox select -> Return Selected: login -> borrow the test
 * item -> on the Dashboard's Currently Borrowed tab, check its row -> click
 * "Return Selected" -> land on /return with exactly that item pre-checked
 * -> add a condition note -> Confirm Return -> item no longer borrowed and
 * the note shows up in History. Run against the real deployed `alpha`
 * environment (same philosophy as golden-path.spec.ts). Reuses the same
 * test fixtures -- no new secret needed.
 */
const TEST_EMAIL = process.env.RMS_TEST_USER_EMAIL
const TEST_PASSWORD = process.env.RMS_TEST_USER_PASSWORD
const TEST_ITEM_ID = process.env.RMS_TEST_ITEM_ID

test.skip(!TEST_EMAIL || !TEST_PASSWORD || !TEST_ITEM_ID, "Missing RMS_TEST_USER_EMAIL/RMS_TEST_USER_PASSWORD/RMS_TEST_ITEM_ID")

// Unique per run: History accumulates every earlier run's note, so a fixed text matches several rows.
const CONDITION = `scuffed corner ${Date.now()}`

test("select a borrowed row on the dashboard, return it with a condition note via /return", async ({ page }) => {
    await page.goto("/test-login")
    await page.getByLabel("Email:").fill(TEST_EMAIL!)
    await page.getByLabel("Password:").fill(TEST_PASSWORD!)
    await page.getByRole("button", { name: "Sign in" }).click()

    await expect(page).toHaveURL(/\/dashboard/)

    await page.goto(`/items/${encodeURIComponent(TEST_ITEM_ID!)}`)
    await Promise.all([
        page.waitForResponse((response) => response.request().method() === "POST"),
        page.getByRole("button", { name: "Borrow" }).click(),
    ])

    // try/finally from here on: the borrow POST above already completed, so a failed
    // assertion from this point on must not leave the shared fixture item stuck borrowed for
    // every other spec that runs after this one in the same CI job. Previously this
    // try/finally started one assertion later (after confirming the "Return" button was
    // visible), so a timeout on that specific assertion skipped cleanup entirely -- exactly
    // the failure mode that left the fixture item stuck across multiple CI runs.
    try {
        await expect(page.getByRole("button", { name: "Return" })).toBeVisible({ timeout: WRITE_WAIT_MS })

        // ListMyBorrowedItems scans+filters, eventually consistent -- poll rather than
        // assert once (same caveat as other specs in this suite).
        const row = page.locator("tr", { has: page.getByRole("link", { name: /^E2E Test/ }) }).first()
        await expect
            .poll(
                async () => {
                    await page.goto("/dashboard?tab=borrowed")
                    return row.isVisible()
                },
                { timeout: WRITE_WAIT_MS, intervals: [2000] }
            )
            .toBe(true)

        await row.getByRole("checkbox").click()
        const returnSelected = page.getByRole("link", { name: "Return Selected (1)" })
        await expect(returnSelected).toBeVisible()
        await returnSelected.click()

        await expect(page).toHaveURL(/\/return\?ids=/)
        const confirmButton = page.getByRole("button", { name: "Confirm Return (1)" })
        await expect(confirmButton).toBeVisible({ timeout: WRITE_WAIT_MS })

        const notes = `e2e-borrowed-multi-return-${Date.now()}`
        await page.locator('input[name="notes"]').fill(notes)
        await page.getByLabel(/^Condition notes for /).fill(CONDITION)

        await Promise.all([page.waitForResponse((response) => response.request().method() === "POST"), confirmButton.click()])
    } finally {
        await page.goto(`/items/${encodeURIComponent(TEST_ITEM_ID!)}`)
        const returnButton = page.getByRole("button", { name: "Return" })
        if (await waitVisible(returnButton)) {
            await returnButton.click()
        }
    }

    await expect(page.getByText("(available)")).toBeVisible({ timeout: WRITE_WAIT_MS })

    // ListHistory scans+filters, eventually consistent -- poll for the condition note to
    // show up under the Dashboard's History tab.
    await expect
        .poll(
            async () => {
                await page.goto("/dashboard?tab=history")
                return page.getByText(CONDITION).isVisible()
            },
            { timeout: WRITE_WAIT_MS, intervals: [2000] }
        )
        .toBe(true)
})
