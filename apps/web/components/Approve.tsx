"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { call } from "@/lib/call";
import { safeHref } from "@/lib/safe-url";

type Item = { packageId: string; name: string; version: string; scope: string; publisher: string; licenceUrl: string | null; knownPrompts: string[] };
type View = { business: { name: string; contact: string; brandColor: string; hasLogo?: boolean }; customerName: string; status: string; approvalExpiresAt: string; approvedAt: string | null; approvedByName: string | null; items: Item[]; canRevoke: boolean };
const STATUS: Record<string, string> = { approved: "You approved this setup.", declined: "You declined this setup.", handed_over: "The technician has handed over. Their access has ended.", revoked: "Access was revoked. Nothing more can be installed with this request.", expired: "This request has expired. Ask your technician for a new link." };

/** The customer's approval page: exact list, licence links, approve / decline, revoke at any time before handover. */
export function Approve({ token }: { token: string }) {
  const qc = useQueryClient();
  const key = ["approve", token];
  const v = useQuery({ queryKey: key, queryFn: () => call<View>(`/v1/approve/${encodeURIComponent(token)}`), retry: false });
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  async function act(path: string, body: unknown) {
    try { await call(path, "POST", body); setErr(""); qc.invalidateQueries({ queryKey: key }); } catch (x) { setErr((x as Error).message); }
  }
  if (v.isLoading) return <p className="text-muted">Loading…</p>;
  if (!v.data) return <p role="alert">This link is not valid. Ask your technician for a new one.</p>;
  const d = v.data;
  return (
    <>
      <header className="rounded-ddh p-4 text-white" style={{ background: /^#[0-9a-f]{6}$/i.test(d.business.brandColor) ? d.business.brandColor : "#2563eb" }}>
        {d.business.hasLogo && <img src={`/v1/approve/${token}/logo`} alt={`${d.business.name} logo`} className="mb-2 h-12 w-auto rounded-ddh bg-white p-1" />}
        <p className="text-sm opacity-90">Software setup request from</p>
        <h1 className="font-display text-2xl font-semibold">{d.business.name}</h1>
        {d.business.contact && <p className="text-sm opacity-90">{d.business.contact}</p>}
      </header>
      <p>Hello {d.customerName}. Your technician wants to install these apps on your PC with Windows Package Manager, from each publisher&apos;s official source, at exactly these versions.</p>
      <ul className="flex flex-col gap-2" data-testid="approve-items">
        {d.items.map((i) => (
          <li key={i.packageId} className="rounded-ddh border border-line bg-surface p-3 text-sm">
            <strong>{i.name}</strong> {i.version} · {i.publisher} · {i.scope === "machine" ? "for all users (needs admin)" : "for this user"}
            {safeHref(i.licenceUrl) && <> · <a className="underline" href={safeHref(i.licenceUrl)!} target="_blank" rel="noopener noreferrer">licence</a></>}
            {i.knownPrompts.length > 0 && <p className="text-muted">May ask: {i.knownPrompts.join(" ")}</p>}
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted">ddotshub never sees your passwords, licence keys or files. You can revoke the technician&apos;s access at any time until they hand over.</p>
      {d.status === "pending" ? (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); act(`/v1/approve/${encodeURIComponent(token)}`, { decision: "approve", name }); }}>
          <label className="flex flex-col gap-1 text-sm">Your name, to record your approval
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoComplete="name" className="rounded-ddh border border-line bg-surface px-3 py-2" /></label>
          <div className="flex gap-2">
            <button className="rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg" data-testid="approve">Approve these apps</button>
            <button type="button" className="rounded-ddh border border-line px-4 py-2" disabled={!name.trim()} onClick={() => act(`/v1/approve/${encodeURIComponent(token)}`, { decision: "decline", name })}>Decline</button>
          </div>
        </form>
      ) : <p role="status" data-testid="approve-status" className="font-medium">{STATUS[d.status] ?? d.status}{d.approvedByName && d.status === "approved" ? ` (${d.approvedByName})` : ""}</p>}
      {d.canRevoke && d.status !== "pending" && (
        <button type="button" className="self-start rounded-ddh border border-danger px-4 py-2 text-danger" onClick={() => act(`/v1/approve/${encodeURIComponent(token)}/revoke`, {})}>Revoke technician access</button>
      )}
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
    </>
  );
}
