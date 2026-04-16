import type { FastifyInstance } from "fastify";

import {
  ApiErrorSchema,
  IdPathSchemaDoc,
  PaginationQuerySchemaDoc,
  SweepHistorySchemaDoc,
  SweepResultSchemaDoc,
  SweepStatsSchemaDoc,
  SweepTriggerBodySchemaDoc,
  okDataSchema,
} from "../docs.js";
import {
  parsePagination,
  requireRole,
  sendError,
  type ApiRouteDeps,
} from "../helpers.js";
import {
  IdPathSchema,
  PaginationSchema,
  SweepTriggerSchema,
} from "../schemas.js";

export async function registerSweepRoutes(
  app: FastifyInstance,
  deps: ApiRouteDeps,
): Promise<void> {
  app.get(
    "",
    {
      schema: {
        summary: "List sweep history",
        tags: ["Sweeps"],
        querystring: PaginationQuerySchemaDoc,
        response: {
          200: {
            type: "object",
            properties: {
              data: { type: "array", items: SweepHistorySchemaDoc },
              page: { type: "integer" },
              pageSize: { type: "integer" },
            },
            required: ["data", "page", "pageSize"],
          },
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

        const query = PaginationSchema.parse(request.query ?? {});
        const { page, pageSize, offset } = parsePagination(query);
        const data = await deps.appContext.sweepEngine.listHistory(
          pageSize,
          offset,
        );
        reply.send({ data, page, pageSize });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.get(
    "/:id",
    {
      schema: {
        summary: "Get sweep by id",
        tags: ["Sweeps"],
        params: IdPathSchemaDoc,
        response: {
          200: okDataSchema(SweepHistorySchemaDoc),
          401: ApiErrorSchema,
          403: ApiErrorSchema,
          404: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        if (!requireRole(request, reply, "read")) {
          return;
        }

        const params = IdPathSchema.parse(request.params);
        const data = await deps.appContext.sweepEngine.getById(params.id);
        reply.send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.post(
    "/trigger",
    {
      schema: {
        summary: "Trigger sweep",
        tags: ["Sweeps"],
        body: SweepTriggerBodySchemaDoc,
        response: {
          200: okDataSchema(SweepResultSchemaDoc),
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema,
          404: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        if (!requireRole(request, reply, "operator")) {
          return;
        }

        const parsed = SweepTriggerSchema.parse(request.body);
        const data = await deps.appContext.sweepEngine.trigger(
          parsed.accountAddressId,
          parsed.tokenId,
        );
        await deps.audit(request, {
          action: "sweep.trigger",
          resourceType: "sweep",
          resourceId: data.sweepId,
        });
        reply.send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.get(
    "/stats",
    {
      schema: {
        summary: "Get sweep statistics",
        tags: ["Sweeps"],
        response: {
          200: okDataSchema(SweepStatsSchemaDoc),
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

        const data = await deps.appContext.sweepEngine.getStats();
        reply.send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );
}
