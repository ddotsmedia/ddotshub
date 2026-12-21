import type { Metadata } from "next";
import { VerifyEmail } from "@/components/EmailLinks";

export const metadata: Metadata = { title: "Confirm your email", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <h1 className="font-display text-2xl font-semibold">Confirm your email</h1>
      <VerifyEmail token={typeof t === "string" ? t : ""} />
    </div>
  );
}
