"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBasket } from "@/lib/basket";
import { call } from "@/lib/call";
import { formatCode } from "@/lib/format";

type Profile = { businessName: string; contact: string; brandColor: string; hasLogo: boolean } | null;
type Job = { id: string; customer_name: string; status: string; count: number; created_at: string; approved_by_name: string | null; has_results: boolean };
const input = "rounded-ddh border border-line bg-surface px-3 py-2";
const btn = "rounded-ddh border border-line px-3 py-1.5 text-sm hover:border-accent disabled:opacity-50";
const LABEL: Record<string, string> = { pending: "Waiting for customer", approved: "Approved", declined: "Declined", handed_over: "Handed over", revoked: "Revoked", expired: "Expired" };

export function Technician() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => call<{ email: string } | null>("/v1/account/me", "GET", undefined, true) });
  const profile = useQuery({ queryKey: ["tech-profile"], queryFn: () => call<Profile>("/v1/tech/profile"), enabled: !!me.data });
  if (me.isLoading || profile.isLoading) return <p className="text-muted">Loading…</p>;
  if (!me.data) return <p>Technician mode needs an account. <Link className="underline" href="/account">Sign in or create one</Link>, then come back.</p>;
  return (
    <div className="flex flex-col gap-5">
      <ProfileForm profile={profile.data ?? null} />
      {profile.data && <><NewJob /><Jobs /></>}
    </div>
  );
}

function ProfileForm({ profile }: { profile: Profile }) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState("");
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try { await call("/v1/tech/profile", "PUT", { businessName: f.get("businessName"), contact: f.get("contact"), brandColor: f.get("brandColor") }); setMsg("Saved."); qc.invalidateQueries({ queryKey: ["tech-profile"] }); }
    catch (x) { setMsg((x as Error).message); }
  }
  return (
    <details open={!profile} className="rounded-ddh border border-line bg-surface p-4">
      <summary className="font-medium">Business profile (shown to customers and on reports)</summary>
      <form onSubmit={save} className="mt-3 flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">Business name<input name="businessName" required minLength={2} maxLength={80} defaultValue={profile?.businessName} className={input} /></label>
        <label className="flex flex-col gap-1 text-sm">Contact (phone, email or address)<input name="contact" maxLength={160} defaultValue={profile?.contact} className={input} /></label>
        <label className="flex items-center gap-2 text-sm">Brand colour<input name="brandColor" type="color" defaultValue={profile?.brandColor ?? "#2563eb"} /></label>
        <button className="self-start rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg">Save profile</button>
        {profile && <LogoField hasLogo={profile.hasLogo} />}
        {msg && <p role="status" className="text-sm">{msg}</p>}
      </form>
    </details>
  );
}

function NewJob() {
  const qc = useQueryClient();
  const basket = useBasket();
  const [customer, setCustomer] = useState("");
  const [link, setLink] = useState("");
  const [err, setErr] = useState("");
  async function create() {
    try {
      const r = await call<{ approvalPath: string }>("/v1/tech/jobs", "POST", { customerName: customer, packageIds: basket.items.map((i) => i.packageId) });
      setLink(`${window.location.origin}${r.approvalPath}`); setCustomer(""); setErr(""); qc.invalidateQueries({ queryKey: ["tech-jobs"] });
    } catch (x) { setErr((x as Error).message); }
  }
  return (
    <section className="flex flex-col gap-2 rounded-ddh border border-line bg-surface p-4" aria-labelledby="newjob-h">
      <h2 id="newjob-h" className="font-display text-lg font-semibold">New customer job</h2>
      <p className="text-sm text-muted">Uses your current selection ({basket.items.length} app(s)). <Link href="/apps" className="underline">Change selection</Link></p>
      <div className="flex flex-wrap gap-2">
        <label className="sr-only" htmlFor="cust">Customer name</label>
        <input id="cust" value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Customer name" maxLength={80} className={input} />
        <button type="button" data-testid="create-job" disabled={!customer.trim() || !basket.items.length} onClick={create} className="rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg disabled:opacity-50">Create approval link</button>
      </div>
      {link && (
        <div className="text-sm" role="status">
          <p>Send this private link to your customer now. It is shown only once and lasts 7 days:</p>
          <p className="break-all font-mono" data-testid="approval-link">{link}</p>
          <button type="button" className={btn} onClick={() => navigator.clipboard?.writeText(link)}>Copy link</button>
        </div>
      )}
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
    </section>
  );
}

function Jobs() {
  const jobs = useQuery({ queryKey: ["tech-jobs"], queryFn: () => call<Job[]>("/v1/tech/jobs"), refetchInterval: 15_000 });
  return (
    <section aria-labelledby="jobs-h" className="flex flex-col gap-3">
      <h2 id="jobs-h" className="font-display text-lg font-semibold">Jobs</h2>
      {jobs.data?.length === 0 && <p className="text-muted">No jobs yet.</p>}
      {jobs.data?.map((j) => <JobCard key={j.id} job={j} />)}
    </section>
  );
}

function JobCard({ job }: { job: Job }) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");
  async function act(fn: () => Promise<void>) { try { await fn(); setMsg(""); qc.invalidateQueries({ queryKey: ["tech-jobs"] }); } catch (x) { setMsg((x as Error).message); } }
  const live = job.status === "approved";
  return (
    <article className="rounded-ddh border border-line bg-surface p-4 text-sm" data-testid="job">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{job.customer_name}</h3>
        <span className="text-muted">{job.count} app(s) · {LABEL[job.status] ?? job.status}{job.approved_by_name ? ` by ${job.approved_by_name}` : ""}{job.has_results ? " · results received" : ""}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={btn} disabled={!live} data-testid="job-plan" onClick={() => act(async () => setCode((await call<{ handoffCode: string }>(`/v1/tech/jobs/${job.id}/plan`, "POST", {})).handoffCode))}>Get install code</button>
        <button type="button" className={btn} disabled={!live} onClick={() => act(async () => { await call(`/v1/tech/jobs/${job.id}/handover`, "POST", {}); setCode(""); })}>Hand over (ends my access)</button>
        <button type="button" className={btn} disabled={!["pending", "approved"].includes(job.status)} onClick={() => act(async () => { await call(`/v1/tech/jobs/${job.id}/revoke`, "POST", {}); setCode(""); })}>Revoke</button>
        <a className={btn} href={`/v1/tech/jobs/${job.id}/report.pdf`}>Download PDF report</a>
      </div>
      {code && live && <p className="mt-2">Enter in the ddotshub app on the customer&apos;s PC: <strong className="font-mono text-lg" data-testid="job-code">{formatCode(code)}</strong></p>}
      {msg && <p role="alert" className="mt-2 text-danger">{msg}</p>}
    </article>
  );
}

/** PNG or JPEG up to 40 KB; checked again on the server, which decides the type from the bytes. */
function LogoField({ hasLogo }: { hasLogo: boolean }) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState("");
  const [v, setV] = useState(0);
  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 40 * 1024) { setMsg("The logo must be 40 KB or smaller."); return; }
    const data = btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())));
    try { await call("/v1/tech/profile/logo", "PUT", { data }); setMsg("Logo saved."); setV((x) => x + 1); qc.invalidateQueries({ queryKey: ["tech-profile"] }); }
    catch (x) { setMsg((x as Error).message); }
  }
  async function remove() {
    try { await call("/v1/tech/profile/logo", "DELETE"); setMsg("Logo removed."); qc.invalidateQueries({ queryKey: ["tech-profile"] }); } catch (x) { setMsg((x as Error).message); }
  }
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3 text-sm" data-testid="logo-field">
      <span>Logo (PNG or JPEG, up to 40 KB). Shown on approval pages and reports.</span>
      {hasLogo && <img src={`/v1/tech/profile/logo?v=${v}`} alt="Your business logo" className="h-12 w-auto self-start rounded-ddh bg-white p-1" data-testid="logo-preview" />}
      <div className="flex flex-wrap items-center gap-2">
        <label className="cursor-pointer rounded-ddh border border-line px-3 py-1.5 hover:border-accent">{hasLogo ? "Replace logo" : "Upload logo"}
          <input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={upload} data-testid="logo-input" /></label>
        {hasLogo && <button type="button" className="rounded-ddh border border-line px-3 py-1.5 hover:border-accent" onClick={remove}>Remove logo</button>}
      </div>
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}
