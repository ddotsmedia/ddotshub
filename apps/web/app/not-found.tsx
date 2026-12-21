import Link from "next/link";
export default function NotFound() {
  return <div className="flex flex-col gap-2"><h1 className="font-display text-2xl font-semibold">Not found</h1><p className="text-muted">That page or app isn&apos;t in the catalogue. <Link href="/apps" className="text-accent underline">Browse apps</Link></p></div>;
}
