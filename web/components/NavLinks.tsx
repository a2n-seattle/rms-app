"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import styles from "./NavLinks.module.css"

export const NAV_ITEMS = [
    { href: "/dashboard", label: "Dashboard" },
    { href: "/browse", label: "Browse" },
    { href: "/batches", label: "Batches" },
] as const

export function isCurrent(pathname: string, href: string): boolean {
    return pathname === href || pathname.startsWith(`${href}/`)
}

// Header row under the band: pill links, the current section filled.
export function NavLinks() {
    const pathname = usePathname() ?? ""
    return (
        <nav className={styles.row} aria-label="Main">
            {NAV_ITEMS.map(({ href, label }) => (
                <Link
                    key={href}
                    href={href}
                    className={styles.link}
                    aria-current={isCurrent(pathname, href) ? "page" : undefined}
                >
                    {label}
                </Link>
            ))}
        </nav>
    )
}
