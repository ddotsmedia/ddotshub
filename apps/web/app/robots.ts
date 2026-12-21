import type { MetadataRoute } from "next";
export default function robots(): MetadataRoute.Robots {
  const base = process.env.PUBLIC_BASE_URL ?? "https://ddotshub.com";
  return { rules: [{ userAgent: "*", allow: "/", disallow: ["/setup", "/admin", "/p/", "/account", "/tech", "/approve/", "/org"] }], sitemap: `${base}/sitemap.xml` };
}
