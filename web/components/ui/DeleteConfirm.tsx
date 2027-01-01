"use client"

import { useEffect } from "react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/Button"
import { Alert } from "@/components/ui/Alert"
import { ActionState } from "@/lib/actionState"
import { useActionFormState } from "@/lib/useActionFormState"

export interface DeleteConfirmStyles {
    form?: string
    warning?: string
    actions?: string
}

interface DeleteConfirmProps {
    action: (prevState: ActionState, formData: FormData) => Promise<ActionState>
    onCancel: () => void
    // Hidden inputs submitted with the form, e.g. { id: "abc" }.
    fields: Record<string, string>
    message: ReactNode
    styles?: DeleteConfirmStyles
    // Called when the action resolves { success: true } without redirecting.
    onSuccess?: () => void
}

// "Are you sure?" form shared by the batch / family / sub-item delete confirmations.
export function DeleteConfirm({ action, onCancel, fields, message, styles = {}, onSuccess }: DeleteConfirmProps) {
    const [state, formAction] = useActionFormState(action)

    useEffect(() => {
        if (state.success) {
            onSuccess?.()
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state])

    return (
        <form action={formAction} className={styles.form}>
            {Object.entries(fields).map(([name, value]) => (
                <input key={name} type="hidden" name={name} value={value} />
            ))}
            <p className={styles.warning}>{message}</p>
            {state.error && <Alert variant="error">{state.error}</Alert>}
            <div className={styles.actions}>
                <Button type="button" variant="secondary" onClick={onCancel}>
                    Cancel
                </Button>
                <Button type="submit" variant="danger">
                    Confirm delete
                </Button>
            </div>
        </form>
    )
}
