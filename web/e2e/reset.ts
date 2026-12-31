import { Amplify } from "aws-amplify"
import { fetchAuthSession, signIn, signOut } from "aws-amplify/auth"
import outputs from "../amplify_outputs.json"
import { resetFixtureState, RmsCall, sweepE2EData } from "../lib/e2eReset"

/**
 * Signs in as the e2e test user straight against Cognito/API Gateway (no browser) and resets
 * the shared fixture item's state, see lib/e2eReset.ts (GH-412). Best-effort at the call
 * sites: a reset that can't run is logged, not fatal, so it can't turn a flaky network blip
 * into a red suite.
 */
export async function resetE2EFixture(options: { sweep?: boolean } = {}): Promise<void> {
    const email = process.env.RMS_TEST_USER_EMAIL
    const password = process.env.RMS_TEST_USER_PASSWORD
    const itemId = process.env.RMS_TEST_ITEM_ID
    const apiUrl = (outputs as { custom?: { apiUrl?: string } }).custom?.apiUrl
    if (!email || !password || !itemId || !apiUrl) {
        return
    }

    Amplify.configure(outputs)
    await signOut().catch(() => undefined)
    await signIn({ username: email, password })
    const session = await fetchAuthSession()
    const idToken = session.tokens?.idToken?.toString()
    const sub = session.userSub
    if (!idToken || !sub) {
        throw new Error("e2e reset: sign-in produced no id token / sub")
    }

    const call: RmsCall = async (path, input) => {
        const response = await fetch(new URL(path, apiUrl), {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: idToken },
            body: JSON.stringify(input),
        })
        const body = await response.json()
        if (!response.ok) {
            throw new Error(body.error ?? `e2e reset: ${path} failed with status ${response.status}`)
        }
        return body
    }

    if (options.sweep) {
        const swept = await sweepE2EData(call, itemId, Date.now(), sub)
        if (swept.batches.length > 0 || swept.subItems.length > 0 || swept.reservations.length > 0 || swept.failed.length > 0) {
            console.log(`e2e sweep: deleted ${swept.batches.length} batch(es), ${swept.subItems.length} sub-item(s), ${swept.reservations.length} reservation(s); ${swept.failed.length} failure(s)`)
        }
    }

    const summary = await resetFixtureState(call, sub, itemId)
    if (summary.returned.length > 0 || summary.cancelled.length > 0) {
        console.log(`e2e reset: returned ${summary.returned.length} item(s), cancelled ${summary.cancelled.length} reservation(s)`)
    }
}
