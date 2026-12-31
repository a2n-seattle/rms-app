import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { HistoryTable } from "./HistoryTable"
import type { HistorySchema, ListHistoryResult } from "@/lib/api/types"

function entry(n: number): HistorySchema {
    return { id: `e${n}`, name: "x", itemId: `item-${n}`, borrower: "b", action: "borrow", notes: "", timestamp: 1000000000000 + n }
}
const page = (ns: number[], nextPageToken?: string): ListHistoryResult => ({ items: ns.map(entry), nextPageToken })

test("prefetches exactly one page ahead after the first render, and Next shows it without another request", async () => {
    const loadPage = jest.fn(async (token: string) => token === "t1" ? page([3, 4], "t2") : page([5]))
    render(<HistoryTable first={page([1, 2], "t1")} loadPage={loadPage} />)

    await waitFor(() => expect(loadPage).toHaveBeenCalledTimes(1))
    expect(loadPage).toHaveBeenCalledWith("t1")

    fireEvent.click(screen.getByRole("button", { name: "Next" }))
    await screen.findByText("item-3")
    expect(screen.queryByText("item-1")).toBeNull()
    // the click itself made no request; the only new one is the prefetch of the page after
    await waitFor(() => expect(loadPage).toHaveBeenCalledTimes(2))
    expect(loadPage.mock.calls).toEqual([["t1"], ["t2"]])
})

test("no request at all when there is no next page", () => {
    const loadPage = jest.fn()
    render(<HistoryTable first={page([1, 2])} loadPage={loadPage} />)
    expect(loadPage).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull()
})

test("a failed prefetch falls back to loading on click", async () => {
    const loadPage = jest.fn()
        .mockRejectedValueOnce(new Error("boom"))
        .mockResolvedValueOnce(page([3]))
    render(<HistoryTable first={page([1, 2], "t1")} loadPage={loadPage} />)

    await waitFor(() => expect(loadPage).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole("button", { name: "Next" }))

    await screen.findByText("item-3")
    expect(loadPage).toHaveBeenCalledTimes(2)
    expect(loadPage).toHaveBeenNthCalledWith(2, "t1")
})

test("a failed load on click shows an error and stays on the page", async () => {
    const loadPage = jest.fn().mockRejectedValue(new Error("boom"))
    render(<HistoryTable first={page([1, 2], "t1")} loadPage={loadPage} />)
    await waitFor(() => expect(loadPage).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole("button", { name: "Next" }))

    await screen.findByRole("alert")
    expect(screen.getByText("item-1")).not.toBeNull()
})

test("Previous returns to the earlier page without a request", async () => {
    const loadPage = jest.fn(async () => page([3]))
    render(<HistoryTable first={page([1, 2], "t1")} loadPage={loadPage} />)
    await waitFor(() => expect(loadPage).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole("button", { name: "Next" }))
    await screen.findByText("item-3")

    fireEvent.click(screen.getByRole("button", { name: "Previous" }))

    expect(screen.getByText("item-1")).not.toBeNull()
    expect(loadPage).toHaveBeenCalledTimes(1)
})
