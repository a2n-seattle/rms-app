"use client"

import { useEffect, useRef, useState } from "react"
import type { RefObject } from "react"
import type { ItemsSchema } from "@/lib/api/types"

export interface ItemSelection {
    selected: Set<string>
    selectedIds: string[]
    headerCheckboxRef: RefObject<HTMLInputElement | null>
    toggle: (id: string) => void
    toggleAll: () => void
}

// Checkbox-selection state shared by the item tables (borrowed items, return, return group,
// resource basket): a set of selected ids, per-row toggle, select-all, and a header checkbox
// ref kept checked/indeterminate to match the selection.
export function useItemSelection(items: ItemsSchema[], initialSelectedIds?: Iterable<string>): ItemSelection {
    const [selected, setSelected] = useState<Set<string>>(new Set(initialSelectedIds ?? []))
    const headerCheckboxRef = useRef<HTMLInputElement>(null)

    useEffect(() => {
        if (!headerCheckboxRef.current) {
            return
        }
        headerCheckboxRef.current.checked = selected.size > 0 && selected.size === items.length
        headerCheckboxRef.current.indeterminate = selected.size > 0 && selected.size < items.length
    }, [items, selected])

    function toggle(id: string) {
        setSelected((prev) => {
            const next = new Set(prev)
            if (next.has(id)) {
                next.delete(id)
            } else {
                next.add(id)
            }
            return next
        })
    }

    function toggleAll() {
        setSelected((prev) => (prev.size === items.length ? new Set() : new Set(items.map((item) => item.id))))
    }

    return { selected, selectedIds: Array.from(selected), headerCheckboxRef, toggle, toggleAll }
}
