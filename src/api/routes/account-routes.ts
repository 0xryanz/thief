import type { FastifyInstance } from "fastify";

import type { ImportAccountInput } from "../../core/account/account-service.js";
import {
  AccountBodySchemaDoc,
  AccountSchemaDoc,
  ApiErrorSchema,
  ConfirmHeaderSchemaDoc,
  DeletedSchema,
  IdPathSchemaDoc,
  PaginationQuerySchemaDoc,
  RiskOverviewSchemaDoc,
  okDataSchema,
  pagedListSchema,
} from "../docs.js";
import {
  ApiError,
  paginateArray,
  parsePagination,
  requireRole,
  requiresConfirmation,
  sendError,
  type ApiRouteDeps,
} from "../helpers.js";
import {
  AccountBodySchema,
  IdPathSchema,
  PaginationSchema,
} from "../schemas.js";

export async function registerAccountRoutes(
  app: FastifyInstance,
  deps: ApiRouteDeps,
): Promise<void> {
  app.get(
    "",
    {
      schema: {
        summary: "List accounts",
        tags: ["Accounts"],
        querystring: PaginationQuerySchemaDoc,
        response: {
          200: pagedListSchema(AccountSchemaDoc),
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
        const { page, pageSize } = parsePagination(query);
        const rows = await deps.appContext.accountService.listAccounts();
        const paged = paginateArray(rows, page, pageSize);
        reply.send({
          data: paged.data,
          page: paged.page,
          pageSize: paged.pageSize,
          total: paged.total,
        });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.post(
    "",
    {
      schema: {
        summary: "Import account",
        description:
          "Imports encrypted account key material and derives addresses.",
        tags: ["Accounts"],
        body: AccountBodySchemaDoc,
        response: {
          201: okDataSchema(AccountSchemaDoc),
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

        const parsed = AccountBodySchema.parse(request.body);
        const input: ImportAccountInput = {
          keyType: parsed.keyType,
          secret: parsed.secret,
        };
        if (parsed.label !== undefined) input.label = parsed.label;
        if (parsed.derivationPath !== undefined)
          input.derivationPath = parsed.derivationPath;
        if (parsed.chainIds !== undefined) input.chainIds = parsed.chainIds;
        if (parsed.maxAddressCount !== undefined)
          input.maxAddressCount = parsed.maxAddressCount;
        if (parsed.gapLimit !== undefined) input.gapLimit = parsed.gapLimit;

        const data = await deps.appContext.accountService.importAccount(input);
        await deps.audit(request, {
          action: "account.import",
          resourceType: "account",
          resourceId: data.id,
        });
        reply.code(201).send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.get(
    "/:id",
    {
      schema: {
        summary: "Get account by id",
        tags: ["Accounts"],
        params: IdPathSchemaDoc,
        response: {
          200: okDataSchema(AccountSchemaDoc),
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
        const data = await deps.appContext.accountService.getAccountById(
          params.id,
        );
        reply.send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.delete(
    "/:id",
    {
      schema: {
        summary: "Delete account",
        description:
          "Admin-only destructive operation. Requires x-confirm-action header.",
        tags: ["Accounts"],
        params: IdPathSchemaDoc,
        headers: ConfirmHeaderSchemaDoc,
        response: {
          200: DeletedSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema,
          404: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        if (!requireRole(request, reply, "admin")) {
          return;
        }

        if (!requiresConfirmation(request, deps.env)) {
          throw new ApiError(
            400,
            "CONFIRMATION_REQUIRED",
            "x-confirm-action header is required",
          );
        }

        const params = IdPathSchema.parse(request.params);
        await deps.appContext.accountService.removeAccount(params.id);
        await deps.audit(request, {
          action: "account.delete",
          resourceType: "account",
          resourceId: params.id,
        });
        reply.send({ data: { deleted: true } });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.get(
    "/:id/addresses",
    {
      schema: {
        summary: "List account addresses",
        tags: ["Accounts"],
        params: IdPathSchemaDoc,
        response: {
          200: okDataSchema({
            type: "array",
            items: {
              type: "object",
              additionalProperties: true,
            },
          }),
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
        const data =
          await deps.appContext.accountService.listAddressesByAccount(
            params.id,
          );
        reply.send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.get(
    "/:id/risk",
    {
      schema: {
        summary: "Get account risk overview",
        tags: ["Accounts"],
        params: IdPathSchemaDoc,
        response: {
          200: okDataSchema(RiskOverviewSchemaDoc),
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
        const data = await deps.appContext.riskController.getRiskOverview(
          params.id,
        );
        reply.send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.post(
    "/:id/restore",
    {
      schema: {
        summary: "Restore account risk status",
        description:
          "Admin-only operation to move account status back to active. Requires x-confirm-action header.",
        tags: ["Accounts"],
        params: IdPathSchemaDoc,
        headers: ConfirmHeaderSchemaDoc,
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
        if (!requireRole(request, reply, "admin")) {
          return;
        }

        if (!requiresConfirmation(request, deps.env)) {
          throw new ApiError(
            400,
            "CONFIRMATION_REQUIRED",
            "x-confirm-action header is required",
          );
        }

        const params = IdPathSchema.parse(request.params);
        const actor = request.auth?.principal ?? "unknown";
        const data = await deps.appContext.riskController.restoreAccount(
          params.id,
          actor,
        );
        await deps.audit(request, {
          action: "account.restore",
          resourceType: "account",
          resourceId: params.id,
        });
        reply.send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );
}
