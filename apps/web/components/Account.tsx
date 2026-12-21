"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBasket, type BasketItem } from "@/lib/basket";
import { formatCode } from "@/lib/format";
import type { LookupApp } from "@/lib/types";

type Me = { id: string; email: string; emailVerified: boolean };
type CollectionRow = { id: string; name: string; rev: number; count: number; updated_at: string };
type Rev = { rev: number; packageIds: string[]; note: string; createdAt: string };
type Collection = { id: string; name: string; latest: Rev; revisions: Rev[] };
type PlanRes = { handoffCode: string; tokenExpiresAt: string; skipped: string[]; rev: number };

async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(path, { method, credentials: "same-origin", headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (r.status === 401 && path === "/v1/account/me") return null as T;
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message ?? `Request failed (${r.status})`);
  return r.json() as Promise<T>;
}
const lookup = async (ids: string[]) => ids.length ? call<LookupApp[]>(`/v1/apps/lookup?ids=${ids.join(",")}`) : [];
const toBasket = (a: LookupApp): BasketItem => ({ packageId: a.packageId, slug: a.slug, name: a.name, publisher: a.publisher, version: a.version, downloadBytes: a.downloadBytes });
const btn = "rounded-ddh border border-line px-3 py-1.5 text-sm hover:border-accent";
const input = "rounded-ddh border border-line bg-surface px-3 py-2";

export function Account() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: () => call<Me | null>("/v1/account/me") });
  if (me.isLoading) return <p className="text-muted">Loading…</p>;
  if (!me.data) return <SignIn onDone={() => qc.invalidateQueries()} />;
  return <Signed me={me.data} />;
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<"login" | "register" | "forgot">("login");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      if (mode === "forgot") { setInfo((await call<{ message: string }>("/v1/account/password/forgot", "POST", { email: f.get("email") })).message); return; }
      await call(`/v1/account/${mode}`, "POST", { email: f.get("email"), password: f.get("password") }); onDone();
    } catch (x) { setErr((x as Error).message); }
  }
  const go = (m: typeof mode) => { setErr(""); setInfo(""); setMode(m); };
  return (
    <form onSubmit={submit} className="flex max-w-sm flex-col gap-3" data-testid="account-form">
      <h2 className="font-display text-lg font-semibold">{mode === "login" ? "Sign in" : mode === "register" ? "Create an account" : "Reset your password"}</h2>
      <label className="flex flex-col gap-1 text-sm">Email<input name="email" type="email" required autoComplete="username" className={input} /></label>
      {mode !== "forgot" && <label className="flex flex-col gap-1 text-sm">Password{mode === "register" && " (at least 12 characters)"}
        <input name="password" type="password" required minLength={mode === "register" ? 12 : 1} autoComplete={mode === "login" ? "current-password" : "new-password"} className={input} /></label>}
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      {info && <p role="status" className="text-sm" data-testid="forgot-info">{info}</p>}
      <button className="rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg">{mode === "login" ? "Sign in" : mode === "register" ? "Create account" : "Email me a reset link"}</button>
      {mode === "login" && <button type="button" className="text-sm underline" onClick={() => go("forgot")}>Forgot your password?</button>}
      <button type="button" className="text-sm underline" onClick={() => go(mode === "login" ? "register" : "login")}>
        {mode === "login" ? "New here? Create an account" : "Have an account? Sign in"}</button>
    </form>
  );
}

function Signed({ me }: { me: Me }) {
  const qc = useQueryClient();
  const basket = useBasket();
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const list = useQuery({ queryKey: ["collections"], queryFn: () => call<CollectionRow[]>("/v1/collections") });
  const save = useMutation({
    mutationFn: () => call("/v1/collections", "POST", { name: name || "My PC", packageIds: basket.items.map((i) => i.packageId) }),
    onSuccess: () => { setName(""); setErr(""); qc.invalidateQueries({ queryKey: ["collections"] }); },
    onError: (e) => setErr((e as Error).message),
  });
  async function deleteAccount(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try { await call("/v1/account/delete", "POST", { password: new FormData(e.currentTarget).get("password") }); qc.invalidateQueries(); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm">Signed in as <strong>{me.email}</strong>.{" "}
        <button type="button" className="underline" onClick={async () => { await call("/v1/account/logout", "POST", {}); qc.invalidateQueries(); }}>Sign out</button></p>
      {!me.emailVerified && <VerifyBanner />}
      <section className="flex flex-col gap-2 rounded-ddh border border-line bg-surface p-4" aria-labelledby="save-h">
        <h2 id="save-h" className="font-display text-lg font-semibold">Save your current selection</h2>
        <p className="text-sm text-muted">{basket.items.length} app(s) selected.</p>
        <div className="flex flex-wrap gap-2">
          <label className="sr-only" htmlFor="col-name">Collection name</label>
          <input id="col-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Collection name, e.g. Home PC" maxLength={80} className={input} />
          <button type="button" data-testid="save-collection" disabled={!basket.items.length || save.isPending} onClick={() => save.mutate()} className="rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg disabled:opacity-50">Save as collection</button>
        </div>
      </section>
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      <section aria-labelledby="list-h" className="flex flex-col gap-3">
        <h2 id="list-h" className="font-display text-lg font-semibold">Collections</h2>
        {list.data?.length === 0 && <p className="text-muted">No collections yet. Pick apps, then save them here.</p>}
        {list.data?.map((c) => <CollectionCard key={c.id} row={c} />)}
      </section>
      <ImportPc onDone={() => qc.invalidateQueries({ queryKey: ["collections"] })} />
      <ChangePassword />
      <details className="text-sm">
        <summary className="text-danger">Delete account and all collections</summary>
        <form onSubmit={deleteAccount} className="mt-2 flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">Confirm with your password<input name="password" type="password" required autoComplete="current-password" className={input} /></label>
          <button className="rounded-ddh border border-danger px-3 py-2 text-danger">Delete permanently</button>
        </form>
      </details>
    </div>
  );
}

function CollectionCard({ row }: { row: CollectionRow }) {
  const qc = useQueryClient();
  const basket = useBasket();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [plan, setPlan] = useState<PlanRes | null>(null);
  const detail = useQuery({ queryKey: ["collection", row.id], queryFn: () => call<Collection>(`/v1/collections/${row.id}`), enabled: open });
  const apps = useQuery({ queryKey: ["lookup", detail.data?.latest.packageIds], queryFn: () => lookup(detail.data!.latest.packageIds), enabled: !!detail.data });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["collections"] }); qc.invalidateQueries({ queryKey: ["collection", row.id] }); };
  async function act(fn: () => Promise<string>) { try { setMsg(await fn()); } catch (x) { setMsg((x as Error).message); } }
  const prev = detail.data?.revisions[1];
  const prevSet = new Set(prev?.packageIds ?? []);
  return (
    <article className="rounded-ddh border border-line bg-surface p-4" data-testid="collection">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-medium">{row.name}</h3>
        <span className="text-sm text-muted">revision {row.rev} · {row.count} app(s)</span>
        <button type="button" className={`${btn} ms-auto`} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Open"}</button>
      </div>
      {open && detail.data && (
        <div className="mt-3 flex flex-col gap-3">
          <ul className="text-sm">
            {apps.data?.map((a) => <li key={a.packageId}>{a.name} {a.version ?? ""}{!a.installable && " · not installable right now"}{prev && !prevSet.has(a.packageId) && <strong> · new in r{detail.data.latest.rev}</strong>}</li>)}
          </ul>
          {prev && <p className="text-sm text-muted">Removed since r{prev.rev}: {prev.packageIds.filter((p) => !detail.data!.latest.packageIds.includes(p)).length}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} onClick={() => act(async () => { basket.replace((apps.data ?? []).filter((a) => a.installable).map(toBasket)); return "Loaded into your selection."; })}>Load into selection</button>
            <button type="button" className={btn} disabled={!basket.items.length} onClick={() => act(async () => {
              const r = await call<{ rev: number; unchanged: boolean }>(`/v1/collections/${row.id}/revisions`, "POST", { packageIds: basket.items.map((i) => i.packageId) });
              refresh(); return r.unchanged ? "No changes to save." : `Saved revision ${r.rev}.`;
            })}>Save selection as new revision</button>
            <button type="button" className={btn} data-testid="collection-plan" onClick={() => act(async () => {
              const p = await call<PlanRes>(`/v1/collections/${row.id}/plan`, "POST", {}); setPlan(p);
              return p.skipped.length ? `${p.skipped.length} app(s) skipped: not installable right now.` : "";
            })}>Create install plan</button>
            <button type="button" className={`${btn} text-danger`} onClick={() => act(async () => { if (!window.confirm(`Delete "${row.name}" and its history?`)) return ""; await call(`/v1/collections/${row.id}`, "DELETE"); refresh(); return ""; })}>Delete</button>
          </div>
          {plan && <p className="text-sm">Enter this code in the ddotshub app within 30 minutes: <strong data-testid="collection-code" className="font-mono text-lg">{formatCode(plan.handoffCode)}</strong></p>}
          {detail.data.revisions.length > 1 && (
            <details className="text-sm"><summary>History</summary>
              <ul>{detail.data.revisions.map((r) => <li key={r.rev}>r{r.rev} · {new Date(r.createdAt).toLocaleString()} · {r.packageIds.length} app(s){r.note && ` · ${r.note}`}</li>)}</ul>
            </details>
          )}
          {msg && <p role="status" className="text-sm">{msg}</p>}
        </div>
      )}
    </article>
  );
}

/** Migration: paste `ddotshub-engine inventory --json` from the old PC. Only WinGet ids and versions are sent. */
function ImportPc({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState("");
  const [msg, setMsg] = useState("");
  async function run() {
    try {
      const items = JSON.parse(text);
      if (!Array.isArray(items)) throw new Error("Paste the JSON list printed by the command.");
      const r = await call<{ matched: number; unmatched: number }>("/v1/collections/import", "POST", { name: "Imported PC", items });
      setMsg(`Created "Imported PC" with ${r.matched} app(s); ${r.unmatched} installed app(s) aren't in the reviewed catalogue yet.`); setText(""); onDone();
    } catch (x) { setMsg(x instanceof SyntaxError ? "That isn't valid JSON." : (x as Error).message); }
  }
  return (
    <details className="rounded-ddh border border-line bg-surface p-4 text-sm">
      <summary className="font-medium">Moving to a new PC? Import your old PC&apos;s apps</summary>
      <p className="mt-2 text-muted">On the old PC run <code>ddotshub-engine inventory --json</code> and paste the output. Only WinGet ids and versions are used; apps outside the reviewed catalogue are skipped.</p>
      <label className="sr-only" htmlFor="inv">Inventory JSON</label>
      <textarea id="inv" value={text} onChange={(e) => setText(e.target.value)} rows={4} className={`${input} mt-2 w-full font-mono`} />
      <button type="button" disabled={!text.trim()} onClick={run} className={`${btn} mt-2`}>Import</button>
      {msg && <p role="status" className="mt-2">{msg}</p>}
    </details>
  );
}

function VerifyBanner() {
  const [msg, setMsg] = useState("");
  async function resend() {
    try { await call("/v1/account/verify/send", "POST", {}); setMsg("Sent. Check your inbox for the new link."); } catch (x) { setMsg((x as Error).message); }
  }
  return (
    <p role="status" className="rounded-ddh border border-warn p-3 text-sm" data-testid="verify-banner">
      Please confirm your email address with the link we sent you. It lets you reset your password and be added to organisations.{" "}
      <button type="button" className="underline" onClick={resend}>Send a new link</button>{msg && <> {msg}</>}
    </p>
  );
}

function ChangePassword() {
  const [msg, setMsg] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget, f = new FormData(form);
    try { await call("/v1/account/password/change", "POST", { current: f.get("current"), password: f.get("password") }); form.reset(); setMsg("Password changed. Other devices were signed out."); }
    catch (x) { setMsg((x as Error).message); }
  }
  return (
    <details className="text-sm">
      <summary>Change password</summary>
      <form onSubmit={submit} className="mt-2 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">Current password<input name="current" type="password" required autoComplete="current-password" className={input} /></label>
        <label className="flex flex-col gap-1">New password (at least 12 characters)<input name="password" type="password" required minLength={12} autoComplete="new-password" className={input} /></label>
        <button className={btn}>Change password</button>
        {msg && <p role="status" className="w-full">{msg}</p>}
      </form>
    </details>
  );
}
