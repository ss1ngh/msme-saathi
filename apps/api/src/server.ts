import "./env";
import Fastify from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import appRoutes from "./routes/app";
import dashboardRoutes, { systemInfo } from "./routes/dashboard";
import financialRoutes from "./routes/financial";
import { db } from "./db";
import { purgeExpired } from "./server/state";

export async function buildServer(opts: { logger?: boolean } = {}) {
  const app = Fastify({
    logger: opts.logger === false ? false : { level: process.env.LOG_LEVEL || "info", redact: ["req.headers.authorization", 'req.headers["x-api-key"]'] },
    bodyLimit: 1_000_000,
    trustProxy: true,
  });
  await app.register(cors, { origin: true, exposedHeaders: ["x-tts-provider", "content-disposition"] });
  await app.register(multipart, { limits: { fileSize: 10_000_000, files: 1 } });
  await app.register(swagger, {
    openapi: {
      openapi: "3.0.3",
      info: {
        title: "MSME Saathi API",
        version: "1.0.0",
        description:
          "Backend for the MSME Saathi Android app and the SIDBI dashboard. App endpoints use a device session token (POST /v1/sessions). Dashboard endpoints use x-api-key or a dashboard JWT. Event schema: DATA_CONTRACT.md.",
      },
      servers: [{ url: "/" }],
      tags: [
        { name: "app", description: "Called by the Android app" },
        { name: "dashboard", description: "Called by the SIDBI dashboard (role: dashboard)" },
        { name: "public", description: "No auth" },
      ],
      components: {
        securitySchemes: {
          sessionToken: { type: "http", scheme: "bearer", description: "Device session token from POST /v1/sessions" },
          apiKey: { type: "apiKey", in: "header", name: "x-api-key" },
          dashboardJwt: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "HS256 JWT with role=dashboard" },
        },
      },
    },
  });
  await app.register(swaggerUi, { routePrefix: "/docs" });

  app.get("/v1/health", { schema: { tags: ["public"], summary: "Health and active providers (no secrets)" } }, async () => {
    await db.$queryRaw`SELECT 1`;
    const s = systemInfo();
    return { ok: true, time: new Date().toISOString(), llm: s.llm.active, router_model: s.llm.routerModel, stt: s.speech.stt_active, tts: s.speech.tts_active, ocr: s.ocr.chain, content_version: s.content.version, rules_version: s.rules_version, hosting_region: s.hosting_region };
  });
  app.get("/", async (_req, reply) => reply.redirect("/docs"));

  await app.register(appRoutes, { prefix: "/v1" });
  await app.register(dashboardRoutes, { prefix: "/v1" });
  await app.register(financialRoutes, { prefix: "/v1" });

  app.setErrorHandler((err, req, reply) => {
    const status = (err as { statusCode?: number }).statusCode || 500;
    if (status >= 500) req.log.error({ err }, "unhandled");
    reply.code(status).send({ error: status === 400 ? "bad_request" : status >= 500 ? "server_error" : "error", message: status >= 500 ? "Something went wrong. Please try again." : (err as Error).message });
  });
  return app;
}

export function startHousekeeping() {
  const t = setInterval(() => purgeExpired().catch(() => {}), 15 * 60_000);
  t.unref();
  purgeExpired().catch(() => {});
}
