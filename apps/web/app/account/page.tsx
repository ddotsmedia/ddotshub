import type { Metadata } from "next";
import { Account } from "@/components/Account";

export const metadata: Metadata = { title: "Account", robots: { index: false, follow: false } };

export default function AccountPage() {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <h1 className="font-display text-2xl font-semibold">Your collections</h1>
      <p className="text-muted">An account is optional. It stores software selections only: app names and versions, never passwords, licence keys or files.</p>
      <Account />
    </div>
  );
}
