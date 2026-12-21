import type { MetadataRoute } from "next";
export default function robots(): MetadataRoute.Robots {
  const base = process.env.PUBLIC_BASE_URL ?? "https://ddotshub.example";
  return { rules: [{ userAgent: "*", allow: "/", disallow: ["/setup", "/admin", "/p/"] }], sitemap: `${base}/sitemap.xml` };
}
