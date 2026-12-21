"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBasket } from "@/lib/basket";
import { call } from "@/lib/call";

type OrgRow = { id: string; name: string; plan: string; role: string };
type Org = { id: string; name: string; plan: string; role: "owner" | "admin" | "viewer"; remoteInstall: boolean; remoteInstallAvailable: boolean; billingEnabled: boolean };
type Device = { id: string; label: string; ring: string; lastSeenAt: string | null; policyRev: number | null; missing: number; outdated: number; ok: number; compliant: boolean; failed: number };
type Policy = { rev: number; package_ids: string[]; note: string; approved_at: string | null; self_approved: boolean; created_at: string };
type Rollout = { policyRev: number; previousRev: number | null; stage: string; pilot: { devices: number; reported: number; compliant: number; failed: number } } | null;
type Member = { account_id: string; email: string; role: string };
type Billing = { mode: string; plan: string; seats: number; devices: number; estimateAedPerMonth: number; note: string };

const input = "rounded-ddh border border-line bg-surface px-3 py-2";
const btn = "rounded-ddh border border-line px-3 py-1.5 text-sm hover:border-accent disabled:opacity-50";
const card = "flex flex-col gap-2 rounded-ddh border border-line bg-surface p-4";

export function Fleet() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: () => call<{ email: string } | null>("/v1/account/me", "GET", undefined, true) });
  const orgs = useQuery({ queryKey: ["orgs"], queryFn: () => call<OrgRow[]>("/v1/orgs"), enabled: !!me.data });
  const [sel, setSel] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  if (me.isLoading) return <p className="text-muted">Loading…</p>;
  if (!me.data) return <p>Organisations need an account. <Link className="underline" href="/account">Sign in or create one</Link>.</p>;
  const current = sel ?? orgs.data?.[0]?.id ?? null;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-2">
        {!!orgs.data?.length && (
          <label className="flex flex-col gap-1 text-sm">Organisation
            <select value={current ?? ""} onChange={(e) => setSel(e.target.value)} className={input}>
              {orgs.data.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.role})</option>)}
            </select></label>
        )}
        <label className="sr-only" htmlFor="org-name">New organisation name</label>
        <input id="org-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="New organisation name" maxLength={80} className={input} />
        <button type="button" className={btn} disabled={name.trim().length < 2} data-testid="create-org" onClick={async () => {
          try { const o = await call<{ id: string }>("/v1/orgs", "POST", { name }); setName(""); setSel(o.id); qc.invalidateQueries({ queryKey: ["orgs"] }); } catch (x) { setErr((x as Error).message); }
        }}>Create organisation</button>
      </div>
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      {current && <OrgView key={current} id={current} />}
    </div>
  );
}

function OrgView({ id }: { id: string }) {
  const org = useQuery({ queryKey: ["org", id], queryFn: () => call<Org>(`/v1/orgs/${id}`) });
  if (!org.data) return <p className="text-muted">Loading…</p>;
  const admin = org.data.role !== "viewer";
  return (
    <>
      <Devices id={id} admin={admin} />
      {admin && <Enrollment id={id} />}
      <Policies id={id} admin={admin} />
      <RolloutCard id={id} admin={admin} />
      <Members id={id} admin={admin} owner={org.data.role === "owner"} />
      {admin && org.data.billingEnabled && <BillingCard id={id} owner={org.data.role === "owner"} />}
      <section className={card} aria-labelledby="remote-h">
        <h2 id="remote-h" className="font-display text-lg font-semibold">Remote installs</h2>
        <p className="text-sm">{org.data.remoteInstallAvailable
          ? (org.data.remoteInstall ? "On: enrolled PCs that opted in install the approved policy through signed plans." : "Off: PCs only report what they have.")
          : "Off on this server until the fleet security review is complete. Devices report compliance only."}</p>
      </section>
      {admin && <a className={`${btn} self-start`} href={`/v1/orgs/${id}/audit.csv`}>Export audit log (CSV)</a>}
    </>
  );
}

function useAct(keys: unknown[][]) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState("");
  const act = async (fn: () => Promise<string | void>) => { try { setMsg((await fn()) ?? ""); keys.forEach((k) => qc.invalidateQueries({ queryKey: k })); } catch (x) { setMsg((x as Error).message); } };
  return { msg, act };
}

function Devices({ id, admin }: { id: string; admin: boolean }) {
  const q = useQuery({ queryKey: ["devices", id], queryFn: () => call<Device[]>(`/v1/orgs/${id}/devices`), refetchInterval: 30_000 });
  const { msg, act } = useAct([["devices", id], ["rollout", id]]);
  return (
    <section className={card} aria-labelledby="dev-h">
      <h2 id="dev-h" className="font-display text-lg font-semibold">Devices</h2>
      {q.data?.length === 0 && <p className="text-sm text-muted">No devices yet. Create an enrollment token below.</p>}
      <ul className="flex flex-col gap-1 text-sm" data-testid="devices">
        {q.data?.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-2">
            <strong>{d.label}</strong>
            <span className="text-muted">{d.ring} · policy r{d.policyRev ?? "–"} · {d.compliant ? "compliant" : `${d.missing} missing, ${d.outdated} outdated`}{d.failed ? ` · ${d.failed} failed` : ""} · {d.lastSeenAt ? `seen ${new Date(d.lastSeenAt).toLocaleString()}` : "never reported"}</span>
            {admin && <>
              <button type="button" className={btn} onClick={() => act(() => call(`/v1/orgs/${id}/devices/${d.id}`, "PATCH", { ring: d.ring === "pilot" ? "broad" : "pilot" }).then(() => {}))}>Move to {d.ring === "pilot" ? "broad" : "pilot"}</button>
              <button type="button" className={btn} onClick={() => act(() => call(`/v1/orgs/${id}/devices/${d.id}/retire`, "POST", {}).then(() => "Device retired."))}>Retire</button>
            </>}
          </li>
        ))}
      </ul>
      {msg && <p role="status" className="text-sm">{msg}</p>}
    </section>
  );
}

function Enrollment({ id }: { id: string }) {
  const [ring, setRing] = useState("broad");
  const [token, setToken] = useState("");
  const { msg, act } = useAct([]);
  return (
    <section className={card} aria-labelledby="enr-h">
      <h2 id="enr-h" className="font-display text-lg font-semibold">Enroll PCs</h2>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">Ring<select value={ring} onChange={(e) => setRing(e.target.value)} className={input}><option value="pilot">pilot</option><option value="broad">broad</option></select></label>
        <button type="button" className={btn} data-testid="new-token" onClick={() => act(async () => setToken((await call<{ token: string }>(`/v1/orgs/${id}/enrollment`, "POST", { ring })).token))}>Create enrollment token (7 days, 25 PCs)</button>
      </div>
      {token && <div className="text-sm" role="status"><p>Run this on each PC as an administrator. The token is shown only once:</p>
        <code className="block break-all rounded-ddh bg-bg p-2" data-testid="enroll-cmd">ddotshub-engine enroll --token {token} --label &lt;PC name&gt;</code></div>}
      {msg && <p role="alert" className="text-sm">{msg}</p>}
    </section>
  );
}

function Policies({ id, admin }: { id: string; admin: boolean }) {
  const basket = useBasket();
  const q = useQuery({ queryKey: ["policies", id], queryFn: () => call<Policy[]>(`/v1/orgs/${id}/policies`) });
  const { msg, act } = useAct([["policies", id], ["rollout", id], ["devices", id]]);
  return (
    <section className={card} aria-labelledby="pol-h">
      <h2 id="pol-h" className="font-display text-lg font-semibold">Software policy</h2>
      {admin && <button type="button" className={`${btn} self-start`} data-testid="draft-policy" disabled={!basket.items.length}
        onClick={() => act(async () => `Draft r${(await call<{ rev: number }>(`/v1/orgs/${id}/policies`, "POST", { packageIds: basket.items.map((i) => i.packageId) })).rev} saved. Another owner or admin approves it.`)}>
        Draft policy from current selection ({basket.items.length} app(s))</button>}
      <ul className="flex flex-col gap-1 text-sm">
        {q.data?.map((p) => (
          <li key={p.rev} className="flex flex-wrap items-center gap-2">
            <span>r{p.rev} · {p.package_ids.length} app(s) · {p.approved_at ? `approved${p.self_approved ? " (self-approved, sole admin)" : ""}` : "draft"}</span>
            {admin && !p.approved_at && <button type="button" className={btn} data-testid="approve-policy" onClick={() => act(async () => { await call(`/v1/orgs/${id}/policies/${p.rev}/approve`, "POST", {}); return `r${p.rev} approved; rolling out to the pilot ring first.`; })}>Approve</button>}
          </li>
        ))}
      </ul>
      {msg && <p role="status" className="text-sm">{msg}</p>}
    </section>
  );
}

function RolloutCard({ id, admin }: { id: string; admin: boolean }) {
  const q = useQuery({ queryKey: ["rollout", id], queryFn: () => call<Rollout>(`/v1/orgs/${id}/rollout`) });
  const { msg, act } = useAct([["rollout", id], ["devices", id]]);
  const r = q.data;
  return (
    <section className={card} aria-labelledby="roll-h">
      <h2 id="roll-h" className="font-display text-lg font-semibold">Staged rollout</h2>
      {!r ? <p className="text-sm text-muted">Approve a policy to start a rollout.</p> : (
        <>
          <p className="text-sm" data-testid="rollout-stage">Policy r{r.policyRev}: <strong>{r.stage}</strong>{r.stage !== "broad" && ` · broad ring stays on ${r.previousRev ? `r${r.previousRev}` : "no policy"}`} · pilot {r.pilot.compliant}/{r.pilot.devices} compliant, {r.pilot.failed} failed, {r.pilot.reported} reported</p>
          {admin && r.stage !== "broad" && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btn} onClick={() => act(() => call(`/v1/orgs/${id}/rollout/promote`, "POST", {}).then(() => "Promoted to all devices."))}>Promote to broad</button>
              {r.stage === "pilot" && <button type="button" className={btn} onClick={() => act(() => call(`/v1/orgs/${id}/rollout/pause`, "POST", {}).then(() => {}))}>Pause</button>}
              {r.stage === "paused" && <button type="button" className={btn} onClick={() => act(() => call(`/v1/orgs/${id}/rollout/resume`, "POST", {}).then(() => {}))}>Resume</button>}
            </div>
          )}
        </>
      )}
      {msg && <p role="status" className="text-sm">{msg}</p>}
    </section>
  );
}

function Members({ id, admin, owner }: { id: string; admin: boolean; owner: boolean }) {
  const q = useQuery({ queryKey: ["members", id], queryFn: () => call<Member[]>(`/v1/orgs/${id}/members`) });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("admin");
  const { msg, act } = useAct([["members", id]]);
  return (
    <section className={card} aria-labelledby="mem-h">
      <h2 id="mem-h" className="font-display text-lg font-semibold">Members</h2>
      <ul className="text-sm">{q.data?.map((m) => <li key={m.account_id}>{m.email} · {m.role}{owner && <> <button type="button" className="underline" onClick={() => act(() => call(`/v1/orgs/${id}/members/${m.account_id}/remove`, "POST", {}).then(() => {}))}>remove</button></>}</li>)}</ul>
      {admin && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-sm">Email of an existing ddotshub account<input value={email} onChange={(e) => setEmail(e.target.value)} type="email" className={input} /></label>
          <label className="flex flex-col gap-1 text-sm">Role<select value={role} onChange={(e) => setRole(e.target.value)} className={input}>{(owner ? ["owner", "admin", "viewer"] : ["admin", "viewer"]).map((r) => <option key={r}>{r}</option>)}</select></label>
          <button type="button" className={btn} disabled={!email} onClick={() => act(async () => { await call(`/v1/orgs/${id}/members`, "POST", { email, role }); setEmail(""); })}>Add</button>
        </div>
      )}
      {msg && <p role="alert" className="text-sm">{msg}</p>}
    </section>
  );
}

function BillingCard({ id, owner }: { id: string; owner: boolean }) {
  const q = useQuery({ queryKey: ["billing", id], queryFn: () => call<Billing>(`/v1/orgs/${id}/billing`) });
  const { msg, act } = useAct([["billing", id], ["org", id]]);
  const b = q.data;
  if (!b) return null;
  return (
    <section className={card} aria-labelledby="bill-h">
      <h2 id="bill-h" className="font-display text-lg font-semibold">Billing <span className="rounded-ddh border border-warn px-2 text-xs">test mode</span></h2>
      <p className="text-sm" data-testid="billing">{b.plan} plan · {b.devices}/{b.seats} devices · estimate AED {b.estimateAedPerMonth}/month. {b.note}</p>
      {owner && <button type="button" className={`${btn} self-start`} onClick={() => act(() => call(`/v1/orgs/${id}/billing/plan`, "POST", { plan: b.plan === "free" ? "team" : "free" }).then(() => {}))}>Switch to {b.plan === "free" ? "team" : "free"} (test)</button>}
      {msg && <p role="alert" className="text-sm">{msg}</p>}
    </section>
  );
}
