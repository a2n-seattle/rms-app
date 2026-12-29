"use client"

import { DeleteConfirm } from "@/components/ui/DeleteConfirm"
import { ActionState } from "@/lib/actionState"
import styles from "../BatchModal.module.css"

interface DeleteBatchConfirmProps {
    name: string
    action: (prevState: ActionState, formData: FormData) => Promise<ActionState>
    onCancel: () => void
}

export function DeleteBatchConfirm({ name, action, onCancel }: DeleteBatchConfirmProps) {
    return (
        <DeleteConfirm
            action={action}
            onCancel={onCancel}
            fields={{ name }}
            message={<>This will delete the batch &quot;{name}&quot; and cannot be undone.</>}
            styles={styles}
        />
    )
}
