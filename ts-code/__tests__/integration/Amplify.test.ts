import { Amplify } from 'aws-amplify'
import { fetchAuthSession, signIn, SignInOutput, signOut } from 'aws-amplify/auth';
import { TestConstants, TestTimestamps } from "../../__dev__/db/DBTestConstants"
import { retryOnThrottle } from "../../__dev__/integ/RetryOnThrottle"
const amplifyOutputs = require('../../../amplify_outputs.json')

// A pre-confirmed Cognito user. signUp can't be used here: it creates an
// UNCONFIRMED user and the pool has no auto-confirm, so signIn would fail.
// Locally, export the same RMS_TEST_USER_* values the e2e suite uses.
const TEST_USER_EMAIL = process.env.RMS_TEST_USER_EMAIL
const TEST_USER_PASSWORD = process.env.RMS_TEST_USER_PASSWORD

/**
 * POSTs to one API Gateway route the way the web/ app does (raw Cognito ID
 * token in Authorization, no "Bearer"), and returns the parsed JSON body.
 * The Lambdas are only reachable through this API (its Cognito authorizer);
 * the authenticated identity-pool role has no lambda:InvokeFunction, by design.
 */
async function callApi(route: string, payload: object): Promise<any> {
    const idToken = (await fetchAuthSession()).tokens?.idToken?.toString()
    expect(idToken).toBeDefined()
    // The alpha tables are provisioned at 1 RCU / 1 WCU: retry (1s/2s/4s/8s) ONLY on the throughput error.
    const { status, body } = await retryOnThrottle(route, async () => {
        const response = await fetch(`${amplifyOutputs.custom.apiUrl}${route}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: idToken as string },
            body: JSON.stringify(payload)
        })
        return { status: response.status, body: await response.json() }
    })
    if (status !== 200) {
        throw new Error(`${route} returned ${status}: ${JSON.stringify(body)}`)
    }
    return body
}

// Item ids are UUIDs; reservation ids are `<epoch ms>-<UUID>`.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const RESERVATION_ID = /^\d+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

describe('Amplify Tests', () => {
    beforeAll(() => {
        if (!TEST_USER_EMAIL || !TEST_USER_PASSWORD) {
            throw new Error('RMS_TEST_USER_EMAIL and RMS_TEST_USER_PASSWORD must be set to a confirmed alpha Cognito user')
        }
        Amplify.configure(amplifyOutputs)
    })

    /**
     * AUTH: Sign In
    */
    test('will sign in when api is called', async () => {
        await expect(
            signIn({
                username: TEST_USER_EMAIL,
                password: TEST_USER_PASSWORD
            }).then((signInOutput : SignInOutput) => signInOutput.isSignedIn)
        ).resolves.toEqual(true)
    }, 100000)

    /**
     * the API rejects a call with no token
    */
    test('will reject an unauthenticated api call', async () => {
        const response = await fetch(`${amplifyOutputs.custom.apiUrl}list-items`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}'
        })
        expect(response.status).toEqual(401)
    }, 100000)

    /**
     * add item and delete item using api
    */
    test('will run successfully when write apis are called', async() => {
        // Ids are kept outside the try so the finally can clean up after a mid-test failure.
        let itemId: string | undefined
        let reservationId: string | undefined
        let reservationId2: string | undefined
        try {
            itemId = await callApi('add-item', {
                name: TestConstants.DISPLAYNAME,
                description: TestConstants.DESCRIPTION,
                tags: [TestConstants.TAG],
                owner: TestConstants.OWNER,
                notes: TestConstants.NOTES
            })
            expect(itemId).toMatch(UUID)

            expect(await callApi('update-tags', {
                name: TestConstants.DISPLAYNAME,
                tags: [TestConstants.TAG]
            })).toEqual(`Successfully updated tags for '${TestConstants.DISPLAYNAME}'`)

            expect(await callApi('borrow-item', {
                ids: [itemId],
                borrower: TestConstants.BORROWER,
                notes: TestConstants.NOTES
            })).toEqual(`Successfully borrowed items '${itemId}'.`)

            expect(await callApi('return-item', {
                ids: [itemId],
                borrower: TestConstants.BORROWER,
                notes: TestConstants.NOTES
            })).toEqual(`Successfully returned items '${itemId}'.`)

            const reservationInput = {
                borrower: TestConstants.BORROWER,
                ids: [itemId],
                startTime: TestTimestamps.START_DATE,
                endTime: TestTimestamps.END_DATE,
                notes: TestConstants.NOTES
            }
            reservationId = await callApi('create-reservation', reservationInput)
            expect(reservationId).toMatch(RESERVATION_ID)

            expect(await callApi('delete-reservation', { id: reservationId }))
                .toEqual(`Successfully deleted reservation '${reservationId}'.`)

            // Create Reservation again to test Borrow
            reservationId2 = await callApi('create-reservation', reservationInput)
            expect(reservationId2).toMatch(RESERVATION_ID)

            expect(await callApi('borrow-from-schedule', { scheduleId: reservationId2, notes: TestConstants.NOTES }))
                .toEqual(`Successfully borrowed items from schedule '${reservationId2}'.`)

            expect(await callApi('create-batch', {
                name: TestConstants.BATCH,
                ids: [itemId],
                groups: [TestConstants.GROUP]
            })).toEqual(`Successfully created batch '${TestConstants.BATCH}'`)

            expect(await callApi('delete-batch', { name: TestConstants.BATCH }))
                .toEqual(`Successfully deleted batch '${TestConstants.BATCH}'`)

            expect(await callApi('delete-item', {
                id: itemId,
                name: TestConstants.DISPLAYNAME,
                description: TestConstants.DESCRIPTION,
                tags: [TestConstants.TAG],
                owner: TestConstants.OWNER,
                notes: TestConstants.NOTES
            })).toEqual(`Deleted a '${TestConstants.DISPLAYNAME}' from the inventory.`)
        } finally {
            // Best-effort cleanup so a failed run doesn't leave test data in alpha.
            const cleanup = async (route: string, payload: object) => { try { await callApi(route, payload) } catch { /* already gone */ } }
            if (reservationId) await cleanup('delete-reservation', { id: reservationId })
            if (reservationId2) await cleanup('delete-reservation', { id: reservationId2 })
            await cleanup('delete-batch', { name: TestConstants.BATCH })
            if (itemId) await cleanup('delete-item', { id: itemId, name: TestConstants.DISPLAYNAME, description: TestConstants.DESCRIPTION, tags: [TestConstants.TAG], owner: TestConstants.OWNER, notes: TestConstants.NOTES })
        }
    }, 100000)

    /**
     * AUTH: Sign Out
     */
    test('will sign out when api is called', async () => {
        await signOut()
        expect((await fetchAuthSession()).tokens).toBeUndefined()
    })
});
