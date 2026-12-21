import type { Metadata } from "next";
import { Fleet } from "@/components/Fleet";

export const metadata: Metadata = { title: "Organisation", robots: { index: false, follow: false } };

export default function OrgPage() {
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <h1 className="font-display text-2xl font-semibold">Organisation fleet</h1>
      <p className="text-muted">Enroll your organisation&apos;s PCs, approve a software policy, and roll it out to a pilot group first. Devices report what they have; installing on them remotely stays off until the security review is complete.</p>
      <Fleet />
    </div>
  );
}
