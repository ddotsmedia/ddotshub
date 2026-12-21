import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { Metadata } from "next";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { Monogram } from "@/components/AppTile";
import { AddButton } from "@/components/AddButton";
import { safeHref } from "@/lib/safe-url";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const app = await api.app((await params).slug);
  return app ? { title: app.name, description: app.summary } : { title: "Not found" };
}

export default async function AppPage({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const app = await api.app((await params).slug);
  if (!app) notFound();
  const latest = app.variants[0];
  const reason = latest?.approval === "withdrawn" ? "this release was withdrawn" : latest?.approval === "expired" || !app.current ? "approval expired; awaiting re-review" : undefined;
  const rows: [string, React.ReactNode][] = [
    ["Publisher", app.publisher], ["Supported OS", app.supportedOs], ["Source", `${app.source} · ${app.sourceId}`],
    ["Approved version", app.current?.version ?? "none"], ["Install scope", app.current?.scope ?? "—"],
    ["Download size", formatBytes(app.current?.downloadBytes)],
    ["Last tested", app.current?.lastTestedAt ? new Date(app.current.lastTestedAt).toISOString().slice(0, 10) : "not yet"],
    ["Licence", safeHref(app.licenceUrl) ? <a href={safeHref(app.licenceUrl)!} rel="noopener noreferrer" target="_blank" className="text-accent underline">Publisher licence terms</a> : "see publisher"],
    ["Known prompts", app.current?.knownPrompts.length ? app.current.knownPrompts.join(" ") : "none recorded"],
  ];
  return (
    <article className="flex max-w-3xl flex-col gap-6">
      <header className="flex items-center gap-4">
        <Monogram name={app.name} size="lg" />
        <div><h1 className="font-display text-2xl font-semibold">{app.name}</h1><p className="text-muted">{app.summary}</p></div>
      </header>
      <div><AddButton disabled={!app.installable} reason={reason}
        item={{ packageId: app.packageId, slug: app.slug, name: app.name, publisher: app.publisher, version: app.current?.version ?? null, downloadBytes: app.current?.downloadBytes ?? null }} /></div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-ddh border border-line bg-surface p-4 sm:grid-cols-[12rem_1fr]">
        {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-sm text-muted">{k}</dt><dd className="text-sm">{v}</dd></div>)}
      </dl>
      {app.variants.length > 1 && (
        <section><h2 className="mb-2 font-semibold">Release history</h2>
          <ul className="text-sm text-muted">{app.variants.map((v) => <li key={v.id}>{v.version} · {v.scope} · {v.approval}</li>)}</ul>
        </section>
      )}
    </article>
  );
}
