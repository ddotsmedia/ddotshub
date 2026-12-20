Public plan-verification keys embedded into the engine (`<keyId>.pem`, SPKI PEM).

- `pnpm --filter @ddotshub/api gen:keys <keyId>` writes a dev key here and the private half to `.env.local`.
- Dev/CI keys are gitignored. Production keys (`ddh-prod-*.pem`, current + next) are committed deliberately once generated from the secret store.
