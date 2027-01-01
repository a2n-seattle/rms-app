"use client"

import { DeleteConfirm } from "@/components/ui/DeleteConfirm"
import { ActionState } from "@/lib/actionState"
import styles from "./EditFamilyModal.module.css"

interface DeleteFamilyConfirmProps {
    familyId: string
    itemCount: number
    action: (prevState: ActionState, formData: FormData) => Promise<ActionState>
    onCancel: () => void
}

export function DeleteFamilyConfirm({ familyId, itemCount, action, onCancel }: DeleteFamilyConfirmProps) {
    return (
        <DeleteConfirm
            action={action}
            onCancel={onCancel}
            fields={{ id: familyId }}
            message={
                <>
                    This will delete {itemCount} sub-item{itemCount === 1 ? "" : "s"} and cannot be undone.
                </>
            }
            styles={styles}
        />
    )
}
