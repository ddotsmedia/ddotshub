import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { Metadata } from "next";
import Link from "next/link";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { UsePackButton } from "@/components/PackActions";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const p = await api.pack((await params).slug);
  return { title: p ? `${p.name} pack` : "Pack not found" };
}

export default async function PackPage({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const pack = await api.pack((await params).slug);
  if (!pack) notFound();
  const unavailable = pack.apps.filter((a) => !a.installable);
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <h1 className="font-display text-2xl font-semibold">{pack.name} pack</h1>
      <p className="text-muted">{pack.summary} Revision {pack.rev}. You can remove any app after adding the pack.</p>
      <ul className="divide-y divide-line rounded-ddh border border-line bg-surface">
        {pack.apps.map((a) => (
          <li key={a.packageId} className="flex items-center justify-between gap-3 p-3 text-sm">
            <span><Link href={`/apps/${a.slug}`} className="font-medium hover:underline">{a.name}</Link><span className="block text-xs text-muted">{a.publisher} · {a.version ?? "—"} · {formatBytes(a.downloadBytes)}</span></span>
            {!a.installable && <span className="text-xs text-warn">not currently installable</span>}
          </li>
        ))}
      </ul>
      {!!unavailable.length && <p className="text-sm text-warn">{unavailable.length} app(s) in this pack are not currently approved and will be left out.</p>}
      <div><UsePackButton apps={pack.apps} /></div>
    </div>
  );
}
