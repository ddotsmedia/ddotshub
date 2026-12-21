"use client";
import { useState } from "react";
import Link from "next/link";
import { call } from "@/lib/call";

const input = "rounded-ddh border border-line bg-surface px-3 py-2";

/** Confirms the address only on a click, so mail scanners that open links do not use the token. */
export function VerifyEmail({ token }: { token: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | string>("idle");
  if (!token) return <p role="alert" className="text-danger">This link is incomplete. Open the link from the email again.</p>;
  if (state === "done") return <p role="status" data-testid="verify-done">Your email is confirmed. <Link className="underline" href="/account">Go to your account</Link></p>;
  return (
    <div className="flex flex-col gap-3">
      <button type="button" data-testid="verify-btn" disabled={state === "busy"} className="self-start rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg disabled:opacity-50"
        onClick={async () => { setState("busy"); try { await call("/v1/account/verify", "POST", { token }); setState("done"); } catch (x) { setState((x as Error).message); } }}>Confirm my email</button>
      {state !== "idle" && state !== "busy" && <p role="alert" className="text-sm text-danger">{state}</p>}
    </div>
  );
}

export function ResetPassword({ token }: { token: string }) {
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");
  if (!token) return <p role="alert" className="text-danger">This link is incomplete. Open the link from the email again.</p>;
  if (done) return <p role="status" data-testid="reset-done">Your password is changed and every device was signed out. <Link className="underline" href="/account">Sign in</Link></p>;
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get("password") !== f.get("confirm")) { setErr("The two passwords do not match."); return; }
    try { await call("/v1/account/password/reset", "POST", { token, password: f.get("password") }); setDone(true); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <form onSubmit={submit} className="flex max-w-sm flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">New password (at least 12 characters)<input name="password" type="password" required minLength={12} autoComplete="new-password" className={input} /></label>
      <label className="flex flex-col gap-1 text-sm">Repeat new password<input name="confirm" type="password" required minLength={12} autoComplete="new-password" className={input} /></label>
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      <button className="rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg">Set new password</button>
    </form>
  );
}
