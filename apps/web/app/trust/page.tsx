import type { Metadata } from "next";
export const metadata: Metadata = { title: "Trust & privacy" };

export default function Trust() {
  return (
    <div className="flex max-w-3xl flex-col gap-5 text-muted">
      <h1 className="font-display text-2xl font-semibold text-fg">Trust &amp; privacy</h1>
      <section><h2 className="font-semibold text-fg">What the client will and won&apos;t do</h2>
        <p>Your choices travel in a separate plan signed with ECDSA P-256. The client verifies the signature over the exact bytes, rejects expired or altered plans, and re-checks each release&apos;s approval with ddotshub before installing. It only ever runs <code>winget install --id &lt;id&gt; --exact --version &lt;v&gt;</code> from the official WinGet source. Plans can never carry commands, file paths or download URLs, and the client never uses <code>--force</code> or skips hash checks.</p></section>
      <section><h2 className="font-semibold text-fg">How releases are approved</h2>
        <p>Each version is reviewed: publisher terms, official source, installer hash and a clean-machine test. Approvals expire and are re-reviewed. A newer release is never substituted silently. If a problem is found, a release is withdrawn and new installs of it are blocked immediately.</p></section>
      <section><h2 className="font-semibold text-fg">Release verification</h2>
        <p>Signed client builds will be published with their certificate details here once the beta is available.</p></section>
      <section><h2 className="font-semibold text-fg">Privacy</h2>
        <p>No account is needed. The list of software on your PC and the client&apos;s logs stay on your PC. Result reporting, when offered, is opt-in and anonymous: package ID, version, state and error code only.</p></section>
      <section><h2 className="font-semibold text-fg">Service status</h2><p>If the service cannot be reached, the client blocks installs rather than guessing whether a release was withdrawn.</p></section>
    </div>
  );
}
