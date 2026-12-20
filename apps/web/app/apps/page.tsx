import { connection } from "next/server";
import type { Metadata } from "next";
import { api } from "@/lib/api";
import { Catalogue } from "@/components/Catalogue";

export const metadata: Metadata = { title: "Apps" };

export default async function AppsPage() {
  await connection();
  const [apps, categories] = await Promise.all([api.apps("?limit=24"), api.categories()]);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-2xl font-semibold">Apps</h1>
      {apps ? <Catalogue initial={apps} categories={categories ?? []} /> : <p role="alert" className="text-danger">The catalogue is temporarily unavailable.</p>}
    </div>
  );
}
