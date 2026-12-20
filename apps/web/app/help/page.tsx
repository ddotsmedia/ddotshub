import type { Metadata } from "next";
export const metadata: Metadata = { title: "Help" };

const sections: [string, string[]][] = [
  ["Windows prompts", ["Some installers ask for administrator permission (UAC). ddotshub lists known prompts before you consent.", "ddotshub never restarts your PC. Apps that need a restart are reported as “restart pending”."]],
  ["If WinGet is missing", ["Install or repair “App Installer” from the Microsoft Store (aka.ms/getwinget), then retry. The client checks this before installing anything."]],
  ["Understanding results", ["installed: confirmed at the approved version.", "current: already at that version or newer; never downgraded.", "blocked: not allowed or not available (for example withdrawn, or missing from the WinGet source).", "failed / unconfirmed / cancelled: can be retried. Retrying leaves installed and current apps untouched."]],
  ["Error recovery", ["If the PC loses power mid-install, the client reconciles on next start by checking what is actually installed.", "Handoff codes last 30 minutes and work once. If one expires, create a fresh plan from the same selection."]],
  ["Reporting a package", ["If an app misbehaves, tell us the app, version and the result shown by the client. We can withdraw a release for everyone immediately."]],
];

export default function Help() {
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <h1 className="font-display text-2xl font-semibold">Help</h1>
      {sections.map(([h, ps]) => <section key={h}><h2 className="mb-1 font-semibold">{h}</h2><ul className="list-disc ps-5 text-muted">{ps.map((p) => <li key={p}>{p}</li>)}</ul></section>)}
    </div>
  );
}
