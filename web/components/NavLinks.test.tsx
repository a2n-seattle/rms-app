import "@testing-library/jest-dom"
import { render, screen } from "@testing-library/react"

let mockPathname = "/dashboard"
jest.mock("next/navigation", () => ({
    usePathname: () => mockPathname,
}))

import { NavLinks, isCurrent } from "./NavLinks"

test("renders the three main links in order", () => {
    render(<NavLinks />)
    const links = screen.getAllByRole("link")
    expect(links.map((l) => l.textContent)).toEqual(["Dashboard", "Browse", "Batches"])
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/dashboard", "/browse", "/batches"])
})

test("marks only the current section with aria-current=page", () => {
    mockPathname = "/browse"
    render(<NavLinks />)
    expect(screen.getByRole("link", { name: "Browse" })).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("aria-current")
    expect(screen.getByRole("link", { name: "Batches" })).not.toHaveAttribute("aria-current")
})

test("a detail page keeps its section marked as current", () => {
    mockPathname = "/batches/some-batch"
    render(<NavLinks />)
    expect(screen.getByRole("link", { name: "Batches" })).toHaveAttribute("aria-current", "page")
})

test("isCurrent does not match a different section with a shared prefix", () => {
    expect(isCurrent("/batchesfoo", "/batches")).toBe(false)
    expect(isCurrent("/batches", "/batches")).toBe(true)
    expect(isCurrent("/items/1", "/browse")).toBe(false)
})
