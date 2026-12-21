import type { Metadata } from "next";
import { ResetPassword } from "@/components/EmailLinks";

export const metadata: Metadata = { title: "Reset your password", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <h1 className="font-display text-2xl font-semibold">Choose a new password</h1>
      <ResetPassword token={typeof t === "string" ? t : ""} />
    </div>
  );
}
