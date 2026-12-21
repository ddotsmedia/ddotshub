"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useBasket } from "@/lib/basket";
import type { LookupApp } from "@/lib/types";
import { formatBytes, totalSize } from "@/lib/format";
import { ConflictDialog } from "./ConflictDialog";
import { HandoffPanel, type CreatedPlan } from "./HandoffPanel";
import { safeHref } from "@/lib/safe-url";

const RID_KEY = "ddh.setup.rid";
/** Same selection → same clientRequestId, so a retried request returns the same plan instead of a duplicate. */
function requestIdFor(ids: string[], fresh = false) {
  const sig = [...ids].sort().join(",");
  try {
    const saved = JSON.parse(sessionStorage.getItem(RID_KEY) ?? "null") as { sig: string; id: string } | null;
    if (!fresh && saved?.sig === sig) return saved.id;
    const id = crypto.randomUUID();
    sessionStorage.setItem(RID_KEY, JSON.stringify({ sig, id }));
    return id;
  } catch { return crypto.randomUUID(); }
}

export function SetupFlow({ clientUrl }: { clientUrl?: string }) {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const { items, remove } = useBasket();
  const ids = items.map((i) => i.packageId);
  const lookup = useQuery({
    queryKey: ["lookup", ids.join(",")], enabled: hydrated && ids.length > 0,
    queryFn: async () => { const r = await fetch(`/v1/apps/lookup?ids=${ids.join(",")}`); if (!r.ok) throw new Error("lookup failed"); return (await r.json()) as LookupApp[]; },
  });
  const [plan, setPlan] = useState<CreatedPlan | null>(null);
  const [ddplan, setDdplan] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);
  const create = useMutation({
    mutationFn: async () => {
      const r = await fetch("/v1/plans", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientRequestId: requestIdFor(ids, fresh), packageIds: ids }) });
      const body = await r.json().catch(() => ({}));
      if (r.status === 429) throw new Error("Too many plans from this network. Wait a minute and try again.");
      if (r.status === 422) throw new Error(`Some apps can no longer be planned: ${(body.rejected ?? []).map((x: { reason: string }) => x.reason).join("; ")}`);
      if (!r.ok) throw new Error(body.message ?? "Could not create a plan.");
      const p = body as CreatedPlan;
      const s = await fetch(`/v1/plans/${p.planId}/signed`, { headers: { authorization: `Bearer ${p.accessToken}` } });
      return { p, signed: s.ok ? await s.text() : null };
    },
    onSuccess: ({ p, signed }) => { setPlan(p); setDdplan(signed); setFresh(false); },
  });

  if (!hydrated) return <p className="text-muted">Loading your selection…</p>;
  if (plan) return <HandoffPanel plan={plan} ddplan={ddplan} clientUrl={clientUrl} onStartFresh={() => { setPlan(null); setDdplan(null); setFresh(true); create.reset(); }} />;

  const info = new Map((lookup.data ?? []).map((a) => [a.packageId, a]));
  const unavailable = items.filter((i) => info.get(i.packageId) && !info.get(i.packageId)!.installable);
  const { bytes, unknown } = totalSize(items.map((i) => ({ downloadBytes: info.get(i.packageId)?.downloadBytes ?? i.downloadBytes })));
  const prompts = (lookup.data ?? []).filter((a) => a.knownPrompts.length);
  const userScope = (lookup.data ?? []).filter((a) => a.scope === "user");

  return (
    <div className="flex flex-col gap-5">
      {!items.length ? (
        <p className="rounded-ddh border border-line bg-surface p-4 text-muted">Your selection is empty. <Link href="/apps" className="text-accent underline">Browse apps</Link> or pick a starter pack.</p>
      ) : (
        <>
          <p aria-live="polite" className="text-sm">{items.length} app(s) · {formatBytes(bytes)} known download{unknown ? ` + ${unknown} of unknown size` : ""}</p>
          <ul className="divide-y divide-line rounded-ddh border border-line bg-surface">
            {items.map((i) => { const a = info.get(i.packageId); return (
              <li key={i.packageId} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <span className="min-w-0"><span className="font-medium">{i.name}</span> <span className="text-muted">{a?.version ?? i.version ?? "—"} · {a?.scope ?? "—"} scope · {formatBytes(a?.downloadBytes ?? i.downloadBytes)}</span>
                  {safeHref(a?.licenceUrl) && <a href={safeHref(a?.licenceUrl)!} target="_blank" rel="noopener noreferrer" className="ms-2 text-accent underline">licence</a>}
                  {a && !a.installable && <span className="ms-2 text-warn">no longer available</span>}</span>
                <button type="button" onClick={() => remove(i.packageId)} className="text-xs text-danger hover:underline" aria-label={`Remove ${i.name}`}>Remove</button>
              </li>); })}
          </ul>
          <section aria-labelledby="compat-h" className="rounded-ddh border border-line bg-surface-2 p-4 text-sm">
            <h2 id="compat-h" className="mb-1 font-semibold">Before you install</h2>
            <ul className="list-disc ps-5 text-muted">
              <li>Requires Windows 11 (x64) with WinGet (App Installer). Apps already at this version or newer are skipped, never downgraded.</li>
              {userScope.length > 0 && <li>{userScope.map((a) => a.name).join(", ")} install for the current Windows user only.</li>}
              {prompts.map((a) => <li key={a.packageId}>{a.name}: {a.knownPrompts.join(" ")}</li>)}
            </ul>
          </section>
        </>
      )}
      {create.isError && <p role="alert" className="text-danger">{(create.error as Error).message}</p>}
      <div>
        <button type="button" disabled={!items.length || create.isPending || lookup.isPending || unavailable.length > 0} onClick={() => create.mutate()}
          className="rounded-ddh bg-accent px-5 py-2.5 font-medium text-accent-fg disabled:cursor-not-allowed disabled:opacity-50" data-testid="create-plan">
          {create.isPending ? "Creating plan…" : "Create plan"}
        </button>
      </div>
      <ConflictDialog open={unavailable.length > 0} title="Some apps are no longer available"
        description={<p>{unavailable.map((u) => u.name).join(", ")} {unavailable.length === 1 ? "was" : "were"} withdrawn or {unavailable.length === 1 ? "its" : "their"} approval expired. Remove {unavailable.length === 1 ? "it" : "them"} to continue.</p>}
        options={[{ label: "Remove and continue", primary: true, onSelect: () => unavailable.forEach((u) => remove(u.packageId)) }]} />
    </div>
  );
}
