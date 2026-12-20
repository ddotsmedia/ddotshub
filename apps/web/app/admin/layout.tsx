import type { Metadata } from "next";
import Link from "next/link";
export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Admin" className="flex gap-4 text-sm"><Link href="/admin">Sign in</Link><Link href="/admin/review">Review queue</Link><Link href="/admin/audit">Audit log</Link></nav>
      {children}
    </div>
  );
}
