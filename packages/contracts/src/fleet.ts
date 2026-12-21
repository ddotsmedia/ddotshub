import { z } from "zod";
import { InstalledItem } from "./updates.js";
import { RunReport } from "./report.js";

/** Phase 5 device-side contracts (engine ↔ API). Org admin APIs are validated in the API only. */
export const DeviceRing = z.enum(["pilot", "broad"]);

export const EnrollReq = z.object({ token: z.string().min(20).max(64).regex(/^[A-Za-z0-9_-]+$/), label: z.string().trim().min(1).max(60) });
export const EnrollRes = z.object({ deviceId: z.uuid(), deviceToken: z.string(), orgName: z.string(), ring: DeviceRing });

export const DesiredItem = z.object({ packageId: z.uuid(), sourceId: z.string(), name: z.string(), version: z.string().nullable() });
export const FleetDesired = z.object({
  orgName: z.string(),
  ring: DeviceRing,
  policyRev: z.number().int().nullable(),
  items: z.array(DesiredItem),
  remoteInstall: z.boolean(),
});

export const DeviceReport = z.object({ inventory: z.array(InstalledItem).max(500), results: RunReport.nullable() });

export type DeviceRing = z.infer<typeof DeviceRing>;
export type EnrollReq = z.infer<typeof EnrollReq>;
export type EnrollRes = z.infer<typeof EnrollRes>;
export type DesiredItem = z.infer<typeof DesiredItem>;
export type FleetDesired = z.infer<typeof FleetDesired>;
export type DeviceReport = z.infer<typeof DeviceReport>;
