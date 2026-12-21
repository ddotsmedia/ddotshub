"use client";
import { useBasket, type BasketItem } from "@/lib/basket";

export function AddButton({ item, disabled, reason }: { item: BasketItem; disabled: boolean; reason?: string }) {
  const selected = useBasket((s) => s.items.some((i) => i.packageId === item.packageId));
  const toggle = useBasket((s) => s.toggle);
  if (disabled) return <p className="rounded-ddh bg-surface-2 px-4 py-2 text-sm text-muted" role="status">Install disabled: {reason}</p>;
  return (
    <button type="button" aria-pressed={selected} onClick={() => toggle(item)} className="rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg">
      {selected ? "Remove from selection" : "Add to selection"}
    </button>
  );
}
