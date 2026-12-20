import type { Metadata } from "next";
import { connection } from "next/server";
import { SetupFlow } from "@/components/SetupFlow";

export const metadata: Metadata = { title: "Setup", robots: { index: false, follow: false } };

export default async function SetupPage() {
  await connection(); // read the client download URL at request time, not build time
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <h1 className="font-display text-2xl font-semibold">Review your setup</h1>
      <p className="text-muted">Check what will be installed, then create a signed plan. The plan is verified on the PC before anything runs.</p>
      <SetupFlow clientUrl={process.env.CLIENT_DOWNLOAD_URL || process.env.NEXT_PUBLIC_CLIENT_DOWNLOAD_URL || undefined} />
    </div>
  );
}
