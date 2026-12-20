import Link from "next/link";
import { connection } from "next/server";
import { api } from "@/lib/api";
import { Catalogue } from "@/components/Catalogue";

export default async function Home() {
  await connection();
  const [apps, categories, packs] = await Promise.all([api.apps("?limit=24"), api.categories(), api.packs()]);
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-2">
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Set up a new Windows PC in one sitting.</h1>
        <p className="max-w-2xl text-muted">Pick your apps, review exactly what will change, then let the ddotshub client install reviewed versions from the official WinGet source. No account needed.</p>
      </section>
      {!!packs?.length && (
        <section aria-labelledby="packs-h">
          <h2 id="packs-h" className="mb-3 font-display text-lg font-semibold">Starter packs</h2>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {packs.map((p) => (
              <li key={p.slug}>
                <Link href={`/packs/${p.slug}`} className="block h-full rounded-ddh border border-line bg-surface p-4 hover:border-accent">
                  <span className="font-medium">{p.name}</span> <span className="text-xs text-muted">{p.count} apps</span>
                  <span className="mt-1 block text-sm text-muted">{p.summary}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {apps ? <Catalogue initial={apps} categories={categories ?? []} /> : <p role="alert" className="text-danger">The catalogue is temporarily unavailable.</p>}
    </div>
  );
}
