"use server"

import { getSession } from "@/lib/session"
import { listHistory } from "@/lib/api/listHistory"
import type { ListHistoryResult } from "@/lib/api/types"

/** One more page of the signed-in user's History tab (GH-469); the first page is rendered by the page itself. */
export async function loadHistoryPage(pageToken: string): Promise<ListHistoryResult> {
    const session = await getSession()
    if (!session) {
        return { items: [] }
    }
    return listHistory(session.idToken, { borrower: session.sub, pageToken })
}
