"use client";
import Link from "next/link";
import type { AppSummary } from "@/lib/types";
import { useBasket } from "@/lib/basket";
import { cx, formatBytes, monogram } from "@/lib/format";

export function Monogram({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return <span aria-hidden className={cx("grid shrink-0 place-items-center rounded-ddh bg-accent-soft font-display font-semibold text-accent", size === "lg" ? "size-16 text-2xl" : "size-11 text-base")}>{monogram(name)}</span>;
}

export function AppTile({ app, view }: { app: AppSummary; view: "grid" | "list" }) {
  const selected = useBasket((s) => s.items.some((i) => i.packageId === app.packageId));
  const toggle = useBasket((s) => s.toggle);
  const item = { packageId: app.packageId, slug: app.slug, name: app.name, publisher: app.publisher, version: app.version, downloadBytes: app.downloadBytes };
  return (
    <li className={cx("flex gap-3 rounded-ddh border bg-surface p-3", selected ? "border-accent ring-1 ring-accent" : "border-line", view === "grid" ? "flex-col" : "items-center")} data-testid="app-tile">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Monogram name={app.name} />
        <div className="min-w-0">
          <Link href={`/apps/${app.slug}`} className="font-medium hover:underline">{app.name}</Link>
          <p className="truncate text-xs text-muted">{app.publisher} · {app.version ?? "no approved version"} · {formatBytes(app.downloadBytes)}</p>
          {view === "list" && <p className="line-clamp-1 text-sm text-muted">{app.summary}</p>}
        </div>
      </div>
      <button type="button" disabled={!app.installable} aria-pressed={selected} onClick={() => toggle(item)}
        aria-label={`${selected ? "Remove" : "Add"} ${app.name}`}
        className={cx("rounded-ddh px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50", selected ? "bg-accent text-accent-fg" : "border border-line hover:bg-surface-2")}>
        {!app.installable ? "Unavailable" : selected ? "Added ✓" : "Add"}
      </button>
    </li>
  );
}
