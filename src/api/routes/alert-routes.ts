import type { FastifyInstance } from "fastify";

import type {
  CreateAlertChannelInput,
  UpdateAlertChannelInput,
} from "../../core/alert/alert-service.js";
import {
  AlertChannelBodySchemaDoc,
  AlertChannelPatchSchemaDoc,
  AlertChannelSchemaDoc,
  AlertTestBodySchemaDoc,
  ApiErrorSchema,
  DeletedSchema,
  IdPathSchemaDoc,
  okDataSchema,
} from "../docs.js";
import { requireRole, sendError, type ApiRouteDeps } from "../helpers.js";
import {
  AlertChannelCreateSchema,
  AlertChannelPatchSchema,
  AlertTestSchema,
  IdPathSchema,
} from "../schemas.js";

export async function registerAlertRoutes(
  app: FastifyInstance,
  deps: ApiRouteDeps,
): Promise<void> {
  app.get(
    "/channels",
    {
      schema: {
        summary: "List alert channels",
        tags: ["Alerts"],
        response: {
          200: okDataSchema({ type: "array", items: AlertChannelSchemaDoc }),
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

        const data = await deps.appContext.alertService.listChannels();
        reply.send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.post(
    "/channels",
    {
      schema: {
        summary: "Create alert channel",
        tags: ["Alerts"],
        body: AlertChannelBodySchemaDoc,
        response: {
          201: okDataSchema(AlertChannelSchemaDoc),
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema,
          409: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        if (!requireRole(request, reply, "operator")) {
          return;
        }

        const parsed = AlertChannelCreateSchema.parse(request.body);
        const input: CreateAlertChannelInput = {
          name: parsed.name,
          channelType: parsed.channelType,
          config: parsed.config,
        };
        if (parsed.minSeverity !== undefined)
          input.minSeverity = parsed.minSeverity;
        if (parsed.enabled !== undefined) input.enabled = parsed.enabled;

        const data = await deps.appContext.alertService.createChannel(input);
        await deps.audit(request, {
          action: "alert.channel.create",
          resourceType: "alert_channel",
          resourceId: data.id,
        });
        reply.code(201).send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.patch(
    "/channels/:id",
    {
      schema: {
        summary: "Update alert channel",
        tags: ["Alerts"],
        params: IdPathSchemaDoc,
        body: AlertChannelPatchSchemaDoc,
        response: {
          200: okDataSchema(AlertChannelSchemaDoc),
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

        const params = IdPathSchema.parse(request.params);
        const parsed = AlertChannelPatchSchema.parse(request.body ?? {});
        const input: UpdateAlertChannelInput = {};
        if (parsed.name !== undefined) input.name = parsed.name;
        if (parsed.config !== undefined) input.config = parsed.config;
        if (parsed.minSeverity !== undefined)
          input.minSeverity = parsed.minSeverity;
        if (parsed.enabled !== undefined) input.enabled = parsed.enabled;

        const data = await deps.appContext.alertService.updateChannel(
          params.id,
          input,
        );
        await deps.audit(request, {
          action: "alert.channel.update",
          resourceType: "alert_channel",
          resourceId: data.id,
        });
        reply.send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.delete(
    "/channels/:id",
    {
      schema: {
        summary: "Delete alert channel",
        tags: ["Alerts"],
        params: IdPathSchemaDoc,
        response: {
          200: DeletedSchema,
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

        const params = IdPathSchema.parse(request.params);
        await deps.appContext.alertService.removeChannel(params.id);
        await deps.audit(request, {
          action: "alert.channel.delete",
          resourceType: "alert_channel",
          resourceId: params.id,
        });
        reply.send({ data: { deleted: true } });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.post(
    "/test",
    {
      schema: {
        summary: "Send test alert",
        tags: ["Alerts"],
        body: AlertTestBodySchemaDoc,
        response: {
          200: okDataSchema({ type: "object", additionalProperties: true }),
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

        const parsed = AlertTestSchema.parse(request.body ?? {});
        const data = await deps.appContext.alertService.testChannel(
          parsed.channelId,
          parsed.payload,
        );
        await deps.audit(request, {
          action: "alert.channel.test",
          resourceType: "alert_channel",
          resourceId: parsed.channelId,
        });
        reply.send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );
}
