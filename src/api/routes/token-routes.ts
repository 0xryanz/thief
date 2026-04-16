import type { FastifyInstance } from "fastify";

import type {
  AddTokenInput,
  UpdateTokenInput,
} from "../../core/token/token-service.js";
import {
  ApiErrorSchema,
  DeletedSchema,
  IdPathSchemaDoc,
  PaginationQuerySchemaDoc,
  TokenBodySchemaDoc,
  TokenPatchSchemaDoc,
  TokenSchemaDoc,
  okDataSchema,
  pagedListSchema,
} from "../docs.js";
import {
  paginateArray,
  parsePagination,
  requireRole,
  sendError,
  type ApiRouteDeps,
} from "../helpers.js";
import {
  IdPathSchema,
  TokenBodySchema,
  TokenListQuerySchema,
  TokenPatchSchema,
} from "../schemas.js";

export async function registerTokenRoutes(
  app: FastifyInstance,
  deps: ApiRouteDeps,
): Promise<void> {
  app.get(
    "",
    {
      schema: {
        summary: "List tokens",
        tags: ["Tokens"],
        querystring: {
          ...PaginationQuerySchemaDoc,
          properties: {
            ...(PaginationQuerySchemaDoc.properties as Record<string, unknown>),
            chainId: { type: "string" },
          },
        },
        response: {
          200: pagedListSchema(TokenSchemaDoc),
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

        const query = TokenListQuerySchema.parse(request.query ?? {});
        const { page, pageSize } = parsePagination(query);
        const rows = await deps.appContext.tokenService.listTokens(
          query.chainId,
        );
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
        summary: "Create token",
        tags: ["Tokens"],
        body: TokenBodySchemaDoc,
        response: {
          201: okDataSchema(TokenSchemaDoc),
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

        const parsed = TokenBodySchema.parse(request.body);
        const input: AddTokenInput = {
          id: parsed.id ?? `${parsed.symbol.toLowerCase()}-${parsed.chainId}`,
          chainId: parsed.chainId,
          symbol: parsed.symbol,
          name: parsed.name,
          tokenType: parsed.tokenType,
          decimals: parsed.decimals,
        };
        if (parsed.contractAddress !== undefined)
          input.contractAddress = parsed.contractAddress;
        if (parsed.minSweepAmount !== undefined)
          input.minSweepAmount = parsed.minSweepAmount;
        if (parsed.sweepGasLimit !== undefined)
          input.sweepGasLimit = parsed.sweepGasLimit;
        if (parsed.enabled !== undefined) input.enabled = parsed.enabled;
        if (parsed.priority !== undefined) input.priority = parsed.priority;

        const data = await deps.appContext.tokenService.addToken(input);
        await deps.audit(request, {
          action: "token.create",
          resourceType: "token",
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
        summary: "Get token by id",
        tags: ["Tokens"],
        params: IdPathSchemaDoc,
        response: {
          200: okDataSchema(TokenSchemaDoc),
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
        const data = await deps.appContext.tokenService.getTokenById(params.id);
        reply.send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.patch(
    "/:id",
    {
      schema: {
        summary: "Update token",
        tags: ["Tokens"],
        params: IdPathSchemaDoc,
        body: TokenPatchSchemaDoc,
        response: {
          200: okDataSchema(TokenSchemaDoc),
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
        const parsed = TokenPatchSchema.parse(request.body ?? {});

        const input: UpdateTokenInput = {};
        if (parsed.symbol !== undefined) input.symbol = parsed.symbol;
        if (parsed.name !== undefined) input.name = parsed.name;
        if (parsed.tokenType !== undefined) input.tokenType = parsed.tokenType;
        if (parsed.contractAddress !== undefined)
          input.contractAddress = parsed.contractAddress;
        if (parsed.decimals !== undefined) input.decimals = parsed.decimals;
        if (parsed.minSweepAmount !== undefined)
          input.minSweepAmount = parsed.minSweepAmount;
        if (parsed.sweepGasLimit !== undefined)
          input.sweepGasLimit = parsed.sweepGasLimit;
        if (parsed.enabled !== undefined) input.enabled = parsed.enabled;
        if (parsed.priority !== undefined) input.priority = parsed.priority;

        const data = await deps.appContext.tokenService.updateToken(
          params.id,
          input,
        );
        await deps.audit(request, {
          action: "token.update",
          resourceType: "token",
          resourceId: data.id,
        });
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
        summary: "Delete token",
        tags: ["Tokens"],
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
        await deps.appContext.tokenService.removeToken(params.id);
        await deps.audit(request, {
          action: "token.delete",
          resourceType: "token",
          resourceId: params.id,
        });
        reply.send({ data: { deleted: true } });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );
}
