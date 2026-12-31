"use client"

import { useEffect, useRef, useState } from "react"
import { Table } from "@/components/ui/Table"
import { Button } from "@/components/ui/Button"
import type { ListHistoryResult } from "@/lib/api/types"
import styles from "./dashboard.module.css"

interface HistoryTableProps {
    first: ListHistoryResult
    loadPage: (pageToken: string) => Promise<ListHistoryResult>
}

/**
 * The History tab (GH-469). Once a page is on screen and has a next page token, the next page is
 * fetched in the background -- exactly one page ahead, never more -- and Next shows it without
 * another request. A failed prefetch is dropped, so Next falls back to loading on click.
 */
export function HistoryTable({ first, loadPage }: HistoryTableProps) {
    const [pages, setPages] = useState<ListHistoryResult[]>([first])
    const [index, setIndex] = useState(0)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const inflight = useRef<Map<string, Promise<ListHistoryResult>>>(new Map())

    const page = pages[index]
    const nextToken = page.nextPageToken

    function fetchPage(token: string): Promise<ListHistoryResult> {
        const existing = inflight.current.get(token)
        if (existing) {
            return existing
        }
        const request = loadPage(token)
        inflight.current.set(token, request)
        // a failed request must not stay cached, or Next would reuse the failure
        request.catch(() => inflight.current.delete(token))
        return request
    }

    useEffect(() => {
        if (nextToken) {
            fetchPage(nextToken).catch(() => undefined)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [nextToken])

    async function next() {
        if (index + 1 < pages.length) {
            setIndex(index + 1)
            return
        }
        if (!nextToken) {
            return
        }
        setLoading(true)
        setError(null)
        try {
            const result = await fetchPage(nextToken)
            setPages((prev) => [...prev, result])
            setIndex(index + 1)
        } catch {
            setError("Could not load more history. Try again.")
        } finally {
            setLoading(false)
        }
    }

    return (
        <>
            <Table>
                <thead>
                    <tr>
                        <th>Item</th>
                        <th>Action</th>
                        <th>When</th>
                        <th>Notes</th>
                        <th>Condition</th>
                    </tr>
                </thead>
                <tbody>
                    {page.items.map((entry) => (
                        <tr key={entry.id}>
                            <td>
                                <a href={`/items/${encodeURIComponent(entry.itemId)}`} className={styles.itemLink}>
                                    {entry.itemId}
                                </a>
                            </td>
                            <td>{entry.action}</td>
                            <td>{new Date(entry.timestamp).toLocaleString()}</td>
                            <td className={styles.notes}>{entry.notes || "—"}</td>
                            <td className={styles.notes}>{entry.condition || "—"}</td>
                        </tr>
                    ))}
                </tbody>
            </Table>
            {error && <p role="alert">{error}</p>}
            {(index > 0 || nextToken) && (
                <div>
                    <Button type="button" variant="secondary" disabled={index === 0} onClick={() => setIndex(index - 1)}>
                        Previous
                    </Button>
                    <Button type="button" variant="secondary" disabled={!nextToken || loading} onClick={next}>
                        Next
                    </Button>
                </div>
            )}
        </>
    )
}
