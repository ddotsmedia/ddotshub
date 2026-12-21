import type { Metadata } from "next";
import { Technician } from "@/components/Technician";

export const metadata: Metadata = { title: "Technician", robots: { index: false, follow: false } };

export default function TechPage() {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <h1 className="font-display text-2xl font-semibold">Technician mode</h1>
      <p className="text-muted">Set up a customer&apos;s PC with their approval. The customer sees exactly what will be installed, can revoke your access at any time, and your access ends when you hand over.</p>
      <Technician />
    </div>
  );
}
