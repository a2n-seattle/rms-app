import { redirect } from "next/navigation"
import { getSession } from "@/lib/session"
import { NavLinks } from "@/components/NavLinks"
import { SignOutButton } from "@/components/SignOutButton"
import { CartProvider } from "@/lib/cart/CartContext"
import { CartBadge } from "@/components/ui/CartBadge"
import themeStyles from "@/components/ui/theme.module.css"
import styles from "./protected-layout.module.css"

export default async function ProtectedLayout({ children }: { children: React.ReactNode }) {
    const session = await getSession()
    if (!session) {
        redirect("/login")
    }

    return (
        <div className={themeStyles.appShell}>
            <CartProvider>
                <header className={styles.band}>
                    <span className={styles.brand}>RMS</span>
                    <span className={styles.userInfo}>{session.name || session.email}</span>
                    <SignOutButton />
                </header>
                <NavLinks />
                <main className={styles.main}>{children}</main>
                <CartBadge />
            </CartProvider>
        </div>
    )
}
