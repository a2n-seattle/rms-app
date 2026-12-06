"use client"

import { signOut } from "aws-amplify/auth"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/Button"
import styles from "./SignOutButton.module.css"

export function SignOutButton() {
    const router = useRouter()

    async function handleSignOut() {
        await signOut()
        router.push("/login")
    }

    return (
        <Button variant="secondary" className={styles.signOut} onClick={handleSignOut}>
            Sign out
        </Button>
    )
}
