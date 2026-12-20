"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useBasket } from "@/lib/basket";
import { formatBytes, totalSize } from "@/lib/format";

function useHydrated() { const [h, setH] = useState(false); useEffect(() => setH(true), []); return h; }

function SelectionList() {
  const { items, remove } = useBasket();
  if (!items.length) return <p className="text-sm text-muted">Nothing selected yet. Add apps or start from a pack.</p>;
  return (
    <ul className="divide-y divide-line">
      {items.map((i) => (
        <li key={i.packageId} className="flex items-center justify-between gap-2 py-2 text-sm">
          <span className="min-w-0 truncate">{i.name}<span className="block text-xs text-muted">{i.version ?? "—"} · {formatBytes(i.downloadBytes)}</span></span>
          <button type="button" onClick={() => remove(i.packageId)} className="text-xs text-danger hover:underline" aria-label={`Remove ${i.name}`}>Remove</button>
        </li>
      ))}
    </ul>
  );
}

function Totals() {
  const items = useBasket((s) => s.items);
  const { bytes, unknown } = totalSize(items);
  return (
    <p aria-live="polite" className="text-sm" data-testid="selection-total">
      <strong>{items.length}</strong> {items.length === 1 ? "app" : "apps"} selected · {bytes ? formatBytes(bytes) : "0 MB"}{unknown ? ` + ${unknown} unknown size` : ""}
    </p>
  );
}

function Continue({ onNavigate }: { onNavigate?: () => void }) {
  const n = useBasket((s) => s.items.length);
  return n ? <Link href="/setup" onClick={onNavigate} className="block rounded-ddh bg-accent px-4 py-2 text-center font-medium text-accent-fg">Review &amp; continue</Link>
    : <button type="button" disabled className="w-full cursor-not-allowed rounded-ddh bg-surface-2 px-4 py-2 font-medium text-muted">Review &amp; continue</button>;
}

/** Desktop: sticky side panel. */
export function SelectionSummary() {
  const hydrated = useHydrated();
  const clear = useBasket((s) => s.clear);
  return (
    <aside aria-label="Your selection" className="sticky top-4 hidden max-h-[calc(100dvh-2rem)] w-72 shrink-0 flex-col gap-3 overflow-auto rounded-ddh border border-line bg-surface p-4 lg:flex">
      <h2 className="font-display font-semibold">Your selection</h2>
      {hydrated ? <><Totals /><SelectionList /><Continue /><button type="button" onClick={clear} className="text-xs text-muted hover:underline">Clear all</button></> : <p className="text-sm text-muted">Loading…</p>}
    </aside>
  );
}

/** Mobile: bottom bar + full-screen review sheet. */
export function MobileSelectionBar() {
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  if (!hydrated) return null;
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-line bg-surface p-3 lg:hidden" data-testid="mobile-bar">
        <div className="flex-1"><Totals /></div>
        <Dialog.Trigger className="rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg">Review</Dialog.Trigger>
      </div>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed inset-0 z-50 flex flex-col gap-3 overflow-auto bg-surface p-4" aria-describedby={undefined}>
          <div className="flex items-center justify-between">
            <Dialog.Title className="font-display text-lg font-semibold">Your selection</Dialog.Title>
            <Dialog.Close className="rounded-ddh border border-line px-3 py-1.5 text-sm">Close</Dialog.Close>
          </div>
          <Totals /><SelectionList /><Continue onNavigate={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
