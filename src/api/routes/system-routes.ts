import type { FastifyInstance } from "fastify";

import { sendError, type ApiRouteDeps } from "../helpers.js";
import {
  ApiErrorSchema,
  HealthLiveSchemaDoc,
  HealthOkSchemaDoc,
  HealthReadySchemaDoc,
} from "../docs.js";

export async function registerSystemRoutes(
  app: FastifyInstance,
  deps: ApiRouteDeps,
): Promise<void> {
  app.get(
    "/health",
    {
      schema: {
        summary: "Liveness and basic service info",
        description: "Returns service status without dependency checks.",
        tags: ["System"],
        response: {
          200: HealthOkSchemaDoc,
        },
      },
    },
    async () => ({
      status: "ok",
      service: "blockchain-sweeper",
    }),
  );

  app.get(
    "/health/ready",
    {
      schema: {
        summary: "Readiness probe",
        description:
          "Checks DB/system dependencies and one chain RPC health sample.",
        tags: ["System"],
        response: {
          200: HealthReadySchemaDoc,
          500: ApiErrorSchema,
        },
      },
    },
    async (_request, reply) => {
      try {
        await deps.appContext.systemStatusService.getStatus();
        const enabledChains =
          await deps.appContext.chainService.listEnabledChains();
        const firstChain = enabledChains.at(0);
        if (firstChain) {
          await deps.appContext.chainService.checkRpcHealth(firstChain.id);
        }
        reply.send({ status: "ready" });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.get(
    "/health/live",
    {
      schema: {
        summary: "Process liveness probe",
        tags: ["System"],
        response: {
          200: HealthLiveSchemaDoc,
        },
      },
    },
    async () => ({
      status: "live",
      uptimeSeconds: Math.floor(process.uptime()),
    }),
  );

  app.get(
    "/metrics",
    {
      schema: {
        summary: "Prometheus metrics",
        description: "Returns metrics in Prometheus exposition format.",
        tags: ["System"],
        produces: ["text/plain"],
        response: {
          200: { type: "string" },
        },
      },
    },
    async (_request, reply) => {
      const body = await deps.appContext.metricsService.renderMetrics();
      reply.header(
        "content-type",
        deps.appContext.metricsService.getContentType(),
      );
      reply.send(body);
    },
  );
}
