import { act, renderHook } from "@testing-library/react"
import type { ItemsSchema } from "@/lib/api/types"
import { useItemSelection } from "./useItemSelection"

const items = [{ id: "a" }, { id: "b" }, { id: "c" }] as ItemsSchema[]

test("starts with the given ids selected", () => {
    const { result } = renderHook(() => useItemSelection(items, ["a", "c"]))
    expect(result.current.selectedIds).toEqual(["a", "c"])
})

test("starts empty when no initial ids are given", () => {
    const { result } = renderHook(() => useItemSelection(items))
    expect(result.current.selectedIds).toEqual([])
})

test("toggle adds and removes an id", () => {
    const { result } = renderHook(() => useItemSelection(items))
    act(() => result.current.toggle("b"))
    expect(result.current.selectedIds).toEqual(["b"])
    act(() => result.current.toggle("b"))
    expect(result.current.selectedIds).toEqual([])
})

test("toggleAll selects everything, then clears when everything is selected", () => {
    const { result } = renderHook(() => useItemSelection(items, ["a"]))
    act(() => result.current.toggleAll())
    expect(result.current.selectedIds).toEqual(["a", "b", "c"])
    act(() => result.current.toggleAll())
    expect(result.current.selectedIds).toEqual([])
})

test("header checkbox ref is checked when all are selected and indeterminate when some are", () => {
    const input = document.createElement("input")
    input.type = "checkbox"
    const { result, rerender } = renderHook(() => {
        const sel = useItemSelection(items, ["a"])
        sel.headerCheckboxRef.current = input
        return sel
    })
    rerender()
    expect(input.indeterminate).toBe(true)
    expect(input.checked).toBe(false)

    act(() => result.current.toggleAll())
    expect(input.checked).toBe(true)
    expect(input.indeterminate).toBe(false)
})
