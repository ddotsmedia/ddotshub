"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { LookupApp } from "@/lib/types";
import { useBasket, type BasketItem } from "@/lib/basket";
import { ConflictDialog } from "./ConflictDialog";

const toItem = (a: LookupApp): BasketItem => ({ packageId: a.packageId, slug: a.slug, name: a.name, publisher: a.publisher, version: a.version, downloadBytes: a.downloadBytes });

/** Adds a pack's installable apps. If the basket already has items, the user must choose merge or replace. */
export function UsePackButton({ apps, label = "Use this pack", go = true }: { apps: LookupApp[]; label?: string; go?: boolean }) {
  const { items, addMany, replace } = useBasket();
  const router = useRouter();
  const [conflict, setConflict] = useState(false);
  const installable = apps.filter((a) => a.installable).map(toItem);
  const done = () => { setConflict(false); if (go) router.push("/apps"); };
  return (
    <>
      <button type="button" disabled={!installable.length} onClick={() => (items.length ? setConflict(true) : (replace(installable), done()))}
        className="rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg disabled:opacity-50">{label}</button>
      <ConflictDialog open={conflict} title="You already have a selection"
        description={<p>Your selection has {items.length} app(s). Add this pack&apos;s {installable.length} app(s) to it, or replace it? Duplicates are merged once.</p>}
        options={[
          { label: "Keep my selection", onSelect: () => setConflict(false) },
          { label: "Replace", onSelect: () => { replace(installable); done(); } },
          { label: "Merge", primary: true, onSelect: () => { addMany(installable); done(); } },
        ]} />
    </>
  );
}
