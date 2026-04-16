import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";

import { createAppContext, type AppContext } from "../app/context.js";
import { getEnv, type Env } from "../config/env.js";
import { closePool } from "../db/client.js";
import { buildLoggerOptions } from "../lib/logger.js";
import { createAuditLogger, sendError, type ApiRouteDeps } from "./helpers.js";
import { registerApiMiddlewares } from "./middlewares/index.js";
import { registerApiRoutes } from "./routes/index.js";
import { registerSwagger } from "./swagger.js";

export interface BuildServerOptions {
  env?: Env;
  appContext?: AppContext;
  runQueueWorker?: boolean;
}

export async function buildServer(
  options?: BuildServerOptions,
): Promise<FastifyInstance> {
  const env = options?.env ?? getEnv();
  const appContext =
    options?.appContext ??
    (await createAppContext({
      runQueueWorker: options?.runQueueWorker ?? true,
    }));

  const app = Fastify({
    logger: buildLoggerOptions({ component: "api-server" }),
    requestIdHeader: "x-request-id",
    genReqId: (request) => {
      const header = request.headers["x-request-id"];
      if (typeof header === "string" && header.length > 0) {
        return header;
      }
      if (Array.isArray(header) && typeof header[0] === "string" && header[0]) {
        return header[0];
      }

      return randomUUID();
    },
  });
  await registerSwagger(app, env);
  registerApiMiddlewares(app, env);

  const deps: ApiRouteDeps = {
    appContext,
    env,
    audit: createAuditLogger(appContext),
  };
  await registerApiRoutes(app, deps);

  app.setErrorHandler((error, _request, reply) => {
    sendError(reply, error);
  });

  app.addHook("onClose", async () => {
    await appContext.scanScheduler.stop();

    if (appContext.scanScheduler.close) {
      await appContext.scanScheduler.close();
    }

    await closePool();
  });

  return app;
}

export async function startApiServer(): Promise<void> {
  const env = getEnv();
  const app = await buildServer({ env, runQueueWorker: true });

  const close = async (): Promise<void> => {
    await app.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void close());
  process.on("SIGTERM", () => void close());

  await app.listen({
    host: "0.0.0.0",
    port: env.API_PORT,
  });
}

// if (import.meta.url === `file://${process.argv[1]}`) {
//   void startApiServer();
// }
