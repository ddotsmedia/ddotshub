"use client";
import { useEffect, useId, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { AppsPage, Category } from "@/lib/types";
import { cx } from "@/lib/format";
import { AppTile } from "./AppTile";
import { MobileSelectionBar, SelectionSummary } from "./SelectionSummary";

function useDebounced<T>(v: T, ms: number) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

export function SearchBar({ value, onChange, controls }: { value: string; onChange: (v: string) => void; controls: string }) {
  return (
    <div role="search" className="flex-1">
      <label htmlFor="ddh-search" className="sr-only">Search apps by name, alias or publisher</label>
      <input id="ddh-search" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Search apps, e.g. zip, browser, Mozilla"
        aria-controls={controls} autoComplete="off" className="w-full rounded-ddh border border-line bg-surface px-4 py-2.5 text-base" />
    </div>
  );
}

export function FilterColumn({ categories, value, onChange }: { categories: Category[]; value: string; onChange: (c: string) => void }) {
  return (
    <nav aria-label="Categories" className="lg:w-48 lg:shrink-0">
      <h2 className="mb-2 hidden text-xs font-semibold uppercase tracking-wide text-muted lg:block">Categories</h2>
      <ul className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:gap-1 lg:overflow-visible">
        {[{ category: "", count: 0 }, ...categories].map((c) => (
          <li key={c.category || "all"}>
            <button type="button" aria-pressed={value === c.category} onClick={() => onChange(c.category)}
              className={cx("w-full whitespace-nowrap rounded-ddh px-3 py-1.5 text-start text-sm", value === c.category ? "bg-accent-soft font-medium text-accent" : "hover:bg-surface-2")}>
              {c.category || "All apps"}{c.category ? <span className="ms-1 text-muted">{c.count}</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Catalogue({ initial, categories }: { initial: AppsPage | null; categories: Category[] }) {
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");
  const dq = useDebounced(q.trim(), 200);
  const resultsId = useId();
  const pristine = !dq && !category;
  const query = useInfiniteQuery({
    queryKey: ["apps", dq, category],
    initialPageParam: "",
    queryFn: async ({ pageParam, signal }) => {
      const sp = new URLSearchParams({ limit: "24" });
      if (dq) sp.set("q", dq);
      if (category) sp.set("category", category);
      if (pageParam) sp.set("cursor", pageParam);
      const r = await fetch(`/v1/apps?${sp}`, { signal });
      if (!r.ok) throw new Error("search failed");
      return (await r.json()) as AppsPage;
    },
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    initialData: pristine && initial ? { pages: [initial], pageParams: [""] } : undefined,
  });
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="flex gap-6">
      <div className="flex min-w-0 flex-1 flex-col gap-4 lg:flex-row">
        <FilterColumn categories={categories} value={category} onChange={setCategory} />
        <section aria-label="Apps" className="min-w-0 flex-1">
          <div className="mb-3 flex items-center gap-2">
            <SearchBar value={q} onChange={setQ} controls={resultsId} />
            <div role="group" aria-label="Layout" className="flex rounded-ddh border border-line">
              {(["grid", "list"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cx("px-3 py-2 text-sm capitalize", view === v && "bg-surface-2 font-medium")}>{v}</button>
              ))}
            </div>
          </div>
          <p className="sr-only" aria-live="polite">{query.isFetching ? "Searching" : `${items.length} apps shown`}</p>
          {query.isError && <p role="alert" className="text-danger">Search is unavailable right now. Try again shortly.</p>}
          {!query.isPending && !items.length && !query.isError && <p className="text-muted">No apps match. Clear the search or pick another category.</p>}
          <ul id={resultsId} className={cx("grid gap-3", view === "grid" ? "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3" : "grid-cols-1")}>
            {items.map((a) => <AppTile key={a.packageId} app={a} view={view} />)}
          </ul>
          {query.hasNextPage && <button type="button" onClick={() => query.fetchNextPage()} className="mt-4 rounded-ddh border border-line px-4 py-2 text-sm">Load more</button>}
        </section>
      </div>
      <SelectionSummary />
      <MobileSelectionBar />
    </div>
  );
}
