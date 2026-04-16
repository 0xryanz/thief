import type { FastifyInstance } from "fastify";

import {
  ApiErrorSchema,
  SchedulerStatusSchemaDoc,
  SystemStatusSchemaDoc,
  okDataSchema,
} from "../docs.js";
import { requireRole, sendError, type ApiRouteDeps } from "../helpers.js";

export async function registerScanRoutes(
  app: FastifyInstance,
  deps: ApiRouteDeps,
): Promise<void> {
  app.get(
    "/status",
    {
      schema: {
        summary: "Get scan scheduler and system status",
        tags: ["Scan"],
        response: {
          200: okDataSchema({
            type: "object",
            properties: {
              scheduler: SchedulerStatusSchemaDoc,
              system: SystemStatusSchemaDoc,
            },
            required: ["scheduler", "system"],
          }),
          401: ApiErrorSchema,
          403: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        if (!requireRole(request, reply, "read")) {
          return;
        }

        const scheduler = await deps.appContext.scanScheduler.getStatus();
        const system = await deps.appContext.systemStatusService.getStatus();
        reply.send({ data: { scheduler, system } });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

}
