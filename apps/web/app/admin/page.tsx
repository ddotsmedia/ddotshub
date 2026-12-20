"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { adminFetch } from "@/lib/admin";

export default function AdminLogin() {
  const [err, setErr] = useState("");
  const router = useRouter();
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try { await adminFetch("/login", { email: f.get("email"), password: f.get("password") }); router.push("/admin/review"); }
    catch (x) { setErr((x as Error).message === "Please sign in." ? "Email or password is incorrect." : (x as Error).message); }
  }
  return (
    <form onSubmit={submit} className="flex max-w-sm flex-col gap-3">
      <h1 className="font-display text-2xl font-semibold">Reviewer sign-in</h1>
      <label className="flex flex-col gap-1 text-sm">Email<input name="email" type="email" required autoComplete="username" className="rounded-ddh border border-line bg-surface px-3 py-2" /></label>
      <label className="flex flex-col gap-1 text-sm">Password<input name="password" type="password" required autoComplete="current-password" className="rounded-ddh border border-line bg-surface px-3 py-2" /></label>
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      <button className="rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg">Sign in</button>
    </form>
  );
}
