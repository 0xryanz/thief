import type { FastifyInstance } from "fastify";

import {
  ApiErrorSchema,
  AuditLogSchemaDoc,
  AuditQuerySchemaDoc,
} from "../docs.js";
import { requireRole, sendError, type ApiRouteDeps } from "../helpers.js";
import { AuditQuerySchema } from "../schemas.js";

export async function registerAuditRoutes(
  app: FastifyInstance,
  deps: ApiRouteDeps,
): Promise<void> {
  app.get(
    "/logs",
    {
      schema: {
        summary: "List audit logs",
        description: "Admin-only endpoint to inspect operational audit events.",
        tags: ["Audit"],
        querystring: AuditQuerySchemaDoc,
        response: {
          200: {
            type: "object",
            properties: {
              data: { type: "array", items: AuditLogSchemaDoc },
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
        if (!requireRole(request, reply, "admin")) {
          return;
        }

        const query = AuditQuerySchema.parse(request.query ?? {});
        const page = query.page ?? 1;
        const pageSize = query.pageSize ?? 50;
        const listInput: {
          actor?: string;
          action?: string;
          limit: number;
          offset: number;
        } = {
          limit: pageSize,
          offset: (page - 1) * pageSize,
        };
        if (query.actor !== undefined) {
          listInput.actor = query.actor;
        }
        if (query.action !== undefined) {
          listInput.action = query.action;
        }

        const data = await deps.appContext.auditService.list(listInput);
        reply.send({ data, page, pageSize });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );
}
