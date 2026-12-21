// Phase 1: jobs run inside the API process. Phase 2+ can start this entry instead and set WORKER_ENABLED=false on the API.
import "reflect-metadata";
process.env.WORKER_ENABLED = "true";
// @ts-expect-error -- compiled JS from the api workspace package; no type declarations are emitted for it.
const { AppModule } = await import("@ddotshub/api/dist/src/app.module.js");
const { NestFactory } = await import("@nestjs/core");
const app = await NestFactory.createApplicationContext(AppModule);
app.enableShutdownHooks();
console.log("ddotshub worker started");
