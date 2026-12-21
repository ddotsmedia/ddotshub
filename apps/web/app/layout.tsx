import type { Metadata } from "next";
import Link from "next/link";
import "../styles/globals.css";
import { Providers } from "./providers";
import { ThemeToggle, THEME_SCRIPT } from "@/components/ThemeToggle";

export const metadata: Metadata = {
  title: { default: "ddotshub — set up a new Windows PC in one sitting", template: "%s · ddotshub" },
  description: "Choose apps on the web, review exactly what will change, and install them on Windows 11 with a signed plan.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body className="bg-bg text-fg antialiased">
        <a href="#main" className="skip-link rounded-ddh bg-accent px-3 py-2 text-accent-fg">Skip to content</a>
        <Providers>
          <header className="border-b border-line bg-surface">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
              <Link href="/" className="font-display text-lg font-semibold tracking-tight">ddots<span className="text-accent">hub</span></Link>
              <nav aria-label="Main" className="order-3 flex w-full gap-4 text-sm text-muted sm:order-none sm:w-auto">
                <Link href="/apps" className="hover:text-fg">Apps</Link>
                <Link href="/setup" className="hover:text-fg">Setup</Link>
                <Link href="/help" className="hover:text-fg">Help</Link>
                <Link href="/trust" className="hover:text-fg">Trust</Link>
                <Link href="/account" className="hover:text-fg">Account</Link>
                <Link href="/tech" className="hover:text-fg">Technician</Link>
                <Link href="/org" className="hover:text-fg">Fleet</Link>
              </nav>
              <div className="ms-auto"><ThemeToggle /></div>
            </div>
          </header>
          <main id="main" className="mx-auto max-w-7xl px-4 pb-32 pt-6 lg:pb-12">{children}</main>
          <footer className="border-t border-line py-6 text-center text-xs text-muted">Windows 11 x64 · apps install from the official WinGet source at reviewed versions · ddotshub never redistributes installers</footer>
        </Providers>
      </body>
    </html>
  );
}
