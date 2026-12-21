"use client";
import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { formatCode } from "@/lib/format";

export type CreatedPlan = { planId: string; accessToken: string; handoffCode: string; expiresAt: string; tokenExpiresAt: string };

export function HandoffPanel({ plan, ddplan, onStartFresh, clientUrl }: { plan: CreatedPlan; ddplan: string | null; onStartFresh: () => void; clientUrl?: string }) {
  const link = `ddotshub://plan/${plan.planId}?t=${encodeURIComponent(plan.accessToken)}`;
  const [qr, setQr] = useState<string>("");
  const [now, setNow] = useState(() => Date.now());
  const expiresMs = new Date(plan.tokenExpiresAt).getTime();
  const left = Math.max(0, expiresMs - now);
  useEffect(() => { QRCode.toDataURL(link, { margin: 1, width: 200 }).then(setQr).catch(() => setQr("")); }, [link]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const href = useMemo(() => (ddplan ? URL.createObjectURL(new Blob([ddplan], { type: "application/json" })) : null), [ddplan]);
  useEffect(() => () => { if (href) URL.revokeObjectURL(href); }, [href]);

  if (left <= 0) return (
    <section className="rounded-ddh border border-warn bg-surface p-5" data-testid="handoff-expired" role="status">
      <h2 className="font-display text-lg font-semibold">This handoff has expired</h2>
      <p className="mt-1 text-sm text-muted">Codes and links last 30 minutes. Your selection is still saved; create a fresh plan to continue.</p>
      <button type="button" onClick={onStartFresh} className="mt-3 rounded-ddh bg-accent px-4 py-2 font-medium text-accent-fg">Start fresh</button>
    </section>
  );
  const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000).toString().padStart(2, "0");
  return (
    <section className="grid gap-5 rounded-ddh border border-accent bg-surface p-5 sm:grid-cols-[1fr_auto]" data-testid="handoff-panel" aria-labelledby="handoff-h">
      <div className="flex flex-col gap-3">
        <h2 id="handoff-h" className="font-display text-lg font-semibold">Your plan is ready</h2>
        <p className="text-sm text-muted">On the Windows PC, open the ddotshub client and enter this code. It works once and expires in <span aria-live="off" data-testid="countdown">{mm}:{ss}</span>.</p>
        <p className="font-mono text-4xl font-semibold tracking-widest" data-testid="handoff-code" aria-label={`Handoff code ${plan.handoffCode.split("").join(" ")}`}>{formatCode(plan.handoffCode)}</p>
        <div className="flex flex-wrap gap-2">
          {href && <a href={href} download={`ddotshub-${plan.planId.slice(0, 8)}.ddplan`} className="rounded-ddh border border-line px-3 py-1.5 text-sm">Download .ddplan</a>}
          <a href={link} className="rounded-ddh border border-line px-3 py-1.5 text-sm">Open in ddotshub client</a>
        </div>
        {clientUrl ? <a href={clientUrl} className="text-sm text-accent underline">Download the Windows client</a> : <p className="text-sm text-muted">Windows client: beta coming soon.</p>}
      </div>
      {qr && <img src={qr} alt="QR code containing the ddotshub plan link" width={200} height={200} className="rounded-ddh bg-white p-2" />}
    </section>
  );
}
