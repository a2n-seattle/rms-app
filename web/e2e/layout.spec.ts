import { test, expect } from "@playwright/test"

/**
 * GH-407: header band + header row, and no sideways scrolling at phone width.
 * Same login boilerplate and fixtures as the other specs (real deployed alpha backend).
 */
const TEST_EMAIL = process.env.RMS_TEST_USER_EMAIL
const TEST_PASSWORD = process.env.RMS_TEST_USER_PASSWORD

test.skip(!TEST_EMAIL || !TEST_PASSWORD, "Missing RMS_TEST_USER_EMAIL/RMS_TEST_USER_PASSWORD")

async function login(page: import("@playwright/test").Page) {
    await page.goto("/test-login")
    await page.getByLabel("Email:").fill(TEST_EMAIL!)
    await page.getByLabel("Password:").fill(TEST_PASSWORD!)
    await page.getByRole("button", { name: "Sign in" }).click()
    await expect(page).toHaveURL(/\/dashboard/)
}

test("header row marks the current page and navigates between sections", async ({ page }) => {
    await login(page)
    const nav = page.getByRole("navigation", { name: "Main" })
    await expect(nav.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page")
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible()

    await nav.getByRole("link", { name: "Browse" }).click()
    await expect(page).toHaveURL(/\/browse/)
    await expect(nav.getByRole("link", { name: "Browse" })).toHaveAttribute("aria-current", "page")
    await expect(nav.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("aria-current")

    await nav.getByRole("link", { name: "Batches" }).click()
    await expect(page).toHaveURL(/\/batches/)
    await expect(nav.getByRole("link", { name: "Batches" })).toHaveAttribute("aria-current", "page")
})

test.describe("phone width (iPhone 14 Pro, 390x844)", () => {
    test.use({ viewport: { width: 390, height: 844 } })

    for (const path of ["/dashboard", "/browse", "/batches"]) {
        test(`${path} has no horizontal scroll`, async ({ page }) => {
            await login(page)
            await page.goto(path)
            await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible()
            const overflow = await page.evaluate(
                () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            )
            expect(overflow).toBeLessThanOrEqual(0)
        })
    }
})
