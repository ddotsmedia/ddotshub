"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adminFetch } from "@/lib/admin";
import { cx } from "@/lib/format";

type V = { id: string; name: string; slug: string; source_id: string; version: string; arch: string; scope: string; approval: string; approval_expires_at: string | null; last_tested_at: string | null; test_evidence: unknown[]; expected_sha256: string | null };
const STATES = ["candidate", "approved", "withdrawn", "expired"] as const;

export default function ReviewQueue() {
  const [state, setState] = useState<(typeof STATES)[number]>("candidate");
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["admin", state], queryFn: () => adminFetch<V[]>(`/variants?state=${state}`) });
  const act = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: string; body: unknown }) => adminFetch(`/variants/${id}/${action}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }),
  });
  const evidence = (id: string) => {
    const note = prompt("Evidence (e.g. Sandbox run report link and result):");
    return note ? [{ type: "reviewer-note", note, variant: id }] : null;
  };
  return (
    <div className="flex flex-col gap-3">
      <h1 className="font-display text-2xl font-semibold">Review queue</h1>
      <div role="group" aria-label="State" className="flex gap-2">
        {STATES.map((s) => <button key={s} type="button" aria-pressed={state === s} onClick={() => setState(s)} className={cx("rounded-ddh border border-line px-3 py-1 text-sm capitalize", state === s && "bg-accent-soft font-medium")}>{s}</button>)}
      </div>
      {list.isError && <p role="alert" className="text-danger">{(list.error as Error).message}</p>}
      {act.isError && <p role="alert" className="text-danger">{(act.error as Error).message}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-start text-sm">
          <thead><tr className="text-muted"><th className="p-2 text-start">App</th><th className="p-2 text-start">WinGet ID</th><th className="p-2 text-start">Version</th><th className="p-2 text-start">Scope</th><th className="p-2 text-start">SHA-256</th><th className="p-2 text-start">Evidence</th><th className="p-2 text-start">Actions</th></tr></thead>
          <tbody>
            {(list.data ?? []).map((v) => (
              <tr key={v.id} className="border-t border-line">
                <td className="p-2">{v.name}</td><td className="p-2 font-mono text-xs">{v.source_id}</td><td className="p-2">{v.version}</td><td className="p-2">{v.scope}</td>
                <td className="p-2 font-mono text-xs">{v.expected_sha256?.slice(0, 12) ?? "—"}</td><td className="p-2">{v.test_evidence.length}</td>
                <td className="flex flex-wrap gap-1 p-2">
                  <button type="button" className="rounded border border-line px-2 py-0.5" onClick={() => { const e = evidence(v.id); if (e) act.mutate({ id: v.id, action: "evidence", body: { evidence: e } }); }}>Add evidence</button>
                  {v.approval === "candidate" && <button type="button" className="rounded bg-accent px-2 py-0.5 text-accent-fg" onClick={() => { const e = evidence(v.id); if (e) act.mutate({ id: v.id, action: "approve", body: { evidence: e } }); }}>Approve</button>}
                  {v.approval !== "withdrawn" && <button type="button" className="rounded border border-danger px-2 py-0.5 text-danger" onClick={() => { const reason = prompt("Reason for withdrawal:"); if (reason) act.mutate({ id: v.id, action: "withdraw", body: { reason } }); }}>Withdraw</button>}
                  {(v.approval === "withdrawn" || v.approval === "expired") && <button type="button" className="rounded border border-line px-2 py-0.5" onClick={() => { const e = evidence(v.id); if (e) act.mutate({ id: v.id, action: "restore", body: { evidence: e } }); }}>Restore</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
