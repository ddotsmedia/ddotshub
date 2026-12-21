import { createApp } from "./app.js";
const app = await createApp();
await app.listen({ port: Number(process.env.API_PORT ?? 3411), host: process.env.API_HOST ?? "0.0.0.0" });
