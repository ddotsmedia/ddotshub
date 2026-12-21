import type { Metadata } from "next";
import { Approve } from "@/components/Approve";

export const metadata: Metadata = { title: "Approve software", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ApprovePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <div className="flex max-w-2xl flex-col gap-4"><Approve token={token} /></div>;
}
