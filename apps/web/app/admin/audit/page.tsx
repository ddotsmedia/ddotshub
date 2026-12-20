"use client";
import { useQuery } from "@tanstack/react-query";
import { adminFetch } from "@/lib/admin";

type A = { actor: string; action: string; target: string; data: unknown; at: string };
export default function Audit() {
  const q = useQuery({ queryKey: ["admin", "audit"], queryFn: () => adminFetch<A[]>("/audit") });
  return (
    <div className="flex flex-col gap-3">
      <h1 className="font-display text-2xl font-semibold">Audit log</h1>
      {q.isError && <p role="alert" className="text-danger">{(q.error as Error).message}</p>}
      <ul className="divide-y divide-line text-sm">{(q.data ?? []).map((a, i) => <li key={i} className="py-2"><span className="text-muted">{new Date(a.at).toISOString().replace("T", " ").slice(0, 19)}</span> · {a.actor} · <strong>{a.action}</strong> · {a.target}</li>)}</ul>
    </div>
  );
}
