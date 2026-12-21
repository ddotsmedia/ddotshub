import type { NextConfig } from "next";

const api = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:3411";
const config: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: new URL("../..", import.meta.url).pathname,
  transpilePackages: ["@ddotshub/contracts"],
  poweredByHeader: false,
  // Same-origin API calls in dev and behind Nginx (which also routes /v1/ straight to the API).
  async rewrites() { return [{ source: "/v1/:path*", destination: `${api}/v1/:path*` }]; },
};
export default config;
