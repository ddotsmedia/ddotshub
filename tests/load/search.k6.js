// Dataset: 100 approved synthetic apps in a separate `ddotshub_load` database, created by
// `apps/api/scripts/seed-load.ts` (never in dev data). 25 VUs for 60 s against GET /v1/apps with mixed queries.
// Gate: p95 < 300 ms. Run: k6 run -e BASE_URL=http://127.0.0.1:3412 tests/load/search.k6.js
import http from "k6/http";
import { check } from "k6";

export const options = {
  vus: 25,
  duration: "60s",
  thresholds: { http_req_duration: ["p(95)<300"], http_req_failed: ["rate<0.01"] },
};
const BASE = __ENV.BASE_URL || "http://127.0.0.1:3411";
const QUERIES = ["", "q=zip", "q=browser", "q=load", "q=publisher%2012", "category=Developer", "category=Media&q=app", "q=tool%205"];

export default function () {
  const q = QUERIES[Math.floor(Math.random() * QUERIES.length)];
  const r = http.get(`${BASE}/v1/apps?limit=24${q ? "&" + q : ""}`);
  check(r, { "status 200": (x) => x.status === 200 });
}
