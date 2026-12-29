"use client"

import { DeleteConfirm } from "@/components/ui/DeleteConfirm"
import { ActionState } from "@/lib/actionState"
import styles from "./EditSubItemModal.module.css"

interface DeleteSubItemConfirmProps {
    itemId: string
    action: (prevState: ActionState, formData: FormData) => Promise<ActionState>
    onClose: () => void
    onCancel: () => void
}

// onSuccess is only reached when deleteSubItemAction didn't redirect -- i.e. this wasn't the
// family's last item, so the page just refreshes in place instead of navigating away.
export function DeleteSubItemConfirm({ itemId, action, onClose, onCancel }: DeleteSubItemConfirmProps) {
    return (
        <DeleteConfirm
            action={action}
            onCancel={onCancel}
            fields={{ id: itemId }}
            message={<>This can&apos;t be undone.</>}
            styles={styles}
            onSuccess={onClose}
        />
    )
}
