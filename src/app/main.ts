import type { FastifyInstance } from "fastify";

import { buildServer } from "../api/server.js";
import { getEnv } from "../config/env.js";
import { bootstrapDatabase } from "../db/bootstrap.js";
import { closePool } from "../db/client.js";
import { logger } from "../lib/logger.js";
import { createAppContext } from "./context.js";
import { seedDefaultChains } from "./default-chain-seed.js";

async function shutdown(
  app: FastifyInstance | undefined,
  signal: string,
): Promise<void> {
  logger.info({ signal }, "Shutdown signal received");

  if (app) {
    await app.close();
    logger.info("HTTP server closed");
  } else {
    await closePool();
    logger.info("Database pool closed");
  }
}

export async function startApplication(): Promise<void> {
  const env = getEnv();
  const startupStartedAt = Date.now();
  let app: FastifyInstance | undefined;

  logger.info(
    {
      workerInProcess: true,
      apiPort: env.API_PORT,
    },
    "Starting thief application",
  );

  logger.info("Startup step 1/5: applying database migrations");
  await bootstrapDatabase();
  logger.info("Startup step 1/5 complete: database is ready");

  logger.info("Startup step 2/5: initializing application context");
  const appContext = await createAppContext({
    runQueueWorker: true,
    skipDatabaseBootstrap: true,
    deferSchedulerStart: true,
  });
  const schedulerStatus = await appContext.scanScheduler.getStatus();
  logger.info(
    {
      schedulerMode: schedulerStatus.mode,
      queueWorkerAttached: schedulerStatus.mode === "bullmq",
    },
    "Startup step 2/5 complete: context initialized",
  );

  logger.info("Startup step 3/5: seeding default chain presets");
  const seedResult = await seedDefaultChains(appContext);
  logger.info(
    {
      chainsCreated: seedResult.chainsCreated,
      tokensCreated: seedResult.tokensCreated,
      schedulerConfigsCreated: seedResult.schedulerConfigsCreated,
      alertChannelsCreated: seedResult.alertChannelsCreated,
    },
    "Startup step 3/5 complete: default chain presets ready",
  );

  logger.info("Startup step 4/5: building API server");
  app = await buildServer({
    env,
    appContext,
    runQueueWorker: true,
  });
  logger.info("Startup step 4/5 complete: API server built");

  const onSignal = (signal: NodeJS.Signals): void => {
    void shutdown(app, signal).then(() => process.exit(0));
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  logger.info("Startup step 5/5: starting network listener");
  await app.listen({ host: "0.0.0.0", port: env.API_PORT });

  logger.info(
    {
      host: "0.0.0.0",
      port: env.API_PORT,
      apiBaseUrl: `http://127.0.0.1:${env.API_PORT}`,
      docsUrl: `http://127.0.0.1:${env.API_PORT}/docs`,
      startupMs: Date.now() - startupStartedAt,
    },
    "thief application started",
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  void startApplication().catch(async (error) => {
    logger.error(
      {
        err: error,
      },
      "Application startup failed",
    );
    await closePool();
    process.exit(1);
  });
}
