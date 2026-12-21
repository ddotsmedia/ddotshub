"use client";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type BasketItem = { packageId: string; slug: string; name: string; publisher: string; version: string | null; downloadBytes: number | null };

type Basket = {
  items: BasketItem[];
  add: (i: BasketItem) => void;
  addMany: (items: BasketItem[]) => void;
  remove: (packageId: string) => void;
  toggle: (i: BasketItem) => void;
  replace: (items: BasketItem[]) => void;
  clear: () => void;
};

const dedupe = (items: BasketItem[]) => [...new Map(items.map((i) => [i.packageId, i])).values()];

export const useBasket = create<Basket>()(persist((set) => ({
  items: [],
  add: (i) => set((s) => ({ items: dedupe([...s.items, i]) })),
  addMany: (items) => set((s) => ({ items: dedupe([...s.items, ...items]) })),
  remove: (id) => set((s) => ({ items: s.items.filter((x) => x.packageId !== id) })),
  toggle: (i) => set((s) => ({ items: s.items.some((x) => x.packageId === i.packageId) ? s.items.filter((x) => x.packageId !== i.packageId) : [...s.items, i] })),
  replace: (items) => set({ items: dedupe(items) }),
  clear: () => set({ items: [] }),
}), { name: "ddh.basket.v1", version: 1 }));
