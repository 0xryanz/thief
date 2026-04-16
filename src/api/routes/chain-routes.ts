import type { FastifyInstance } from "fastify";

import type {
  AddChainInput,
  UpdateChainInput,
} from "../../core/chain/chain-service.js";
import {
  ApiErrorSchema,
  ChainBodySchemaDoc,
  ChainPatchSchemaDoc,
  ChainSchemaDoc,
  ConfirmHeaderSchemaDoc,
  DeletedSchema,
  IdPathSchemaDoc,
  PaginationQuerySchemaDoc,
  RpcHealthSchemaDoc,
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
  ChainBodySchema,
  ChainPatchSchema,
  IdPathSchema,
  PaginationSchema,
} from "../schemas.js";

export async function registerChainRoutes(
  app: FastifyInstance,
  deps: ApiRouteDeps,
): Promise<void> {
  app.get(
    "",
    {
      schema: {
        summary: "List chains",
        tags: ["Chains"],
        querystring: PaginationQuerySchemaDoc,
        response: {
          200: pagedListSchema(ChainSchemaDoc),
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
        const rows = await deps.appContext.chainService.listChains();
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
        summary: "Create chain",
        tags: ["Chains"],
        body: ChainBodySchemaDoc,
        response: {
          201: okDataSchema(ChainSchemaDoc),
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

        const parsed = ChainBodySchema.parse(request.body);
        const input: AddChainInput = {
          id: parsed.id,
          name: parsed.name,
          chainType: parsed.chainType,
          nativeSymbol: parsed.nativeSymbol,
          rpcEndpoints: parsed.rpcEndpoints,
          collectorAddress: parsed.collectorAddress,
        };
        if (parsed.chainId !== undefined) input.chainId = parsed.chainId;
        if (parsed.nativeDecimals !== undefined)
          input.nativeDecimals = parsed.nativeDecimals;
        if (parsed.explorerUrl !== undefined)
          input.explorerUrl = parsed.explorerUrl;
        if (parsed.confirmations !== undefined)
          input.confirmations = parsed.confirmations;
        if (parsed.scanIntervalMs !== undefined)
          input.scanIntervalMs = parsed.scanIntervalMs;
        if (parsed.gasStrategy !== undefined)
          input.gasStrategy = parsed.gasStrategy;
        if (parsed.minSweepWei !== undefined)
          input.minSweepWei = parsed.minSweepWei;
        if (parsed.enabled !== undefined) input.enabled = parsed.enabled;

        const data = await deps.appContext.chainService.addChain(input);
        await deps.audit(request, {
          action: "chain.create",
          resourceType: "chain",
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
        summary: "Get chain by id",
        tags: ["Chains"],
        params: IdPathSchemaDoc,
        response: {
          200: okDataSchema(ChainSchemaDoc),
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
        const data = await deps.appContext.chainService.getChainById(params.id);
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
        summary: "Update chain",
        tags: ["Chains"],
        params: IdPathSchemaDoc,
        body: ChainPatchSchemaDoc,
        response: {
          200: okDataSchema(ChainSchemaDoc),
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
        const parsed = ChainPatchSchema.parse(request.body ?? {});

        const input: UpdateChainInput = {};
        if (parsed.name !== undefined) input.name = parsed.name;
        if (parsed.chainType !== undefined) input.chainType = parsed.chainType;
        if (parsed.chainId !== undefined) input.chainId = parsed.chainId;
        if (parsed.nativeSymbol !== undefined)
          input.nativeSymbol = parsed.nativeSymbol;
        if (parsed.nativeDecimals !== undefined)
          input.nativeDecimals = parsed.nativeDecimals;
        if (parsed.rpcEndpoints !== undefined)
          input.rpcEndpoints = parsed.rpcEndpoints;
        if (parsed.explorerUrl !== undefined)
          input.explorerUrl = parsed.explorerUrl;
        if (parsed.confirmations !== undefined)
          input.confirmations = parsed.confirmations;
        if (parsed.scanIntervalMs !== undefined)
          input.scanIntervalMs = parsed.scanIntervalMs;
        if (parsed.gasStrategy !== undefined)
          input.gasStrategy = parsed.gasStrategy;
        if (parsed.collectorAddress !== undefined)
          input.collectorAddress = parsed.collectorAddress;
        if (parsed.minSweepWei !== undefined)
          input.minSweepWei = parsed.minSweepWei;
        if (parsed.enabled !== undefined) input.enabled = parsed.enabled;

        const data = await deps.appContext.chainService.updateChain(
          params.id,
          input,
        );
        await deps.audit(request, {
          action: "chain.update",
          resourceType: "chain",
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
        summary: "Delete chain",
        description:
          "Admin-only destructive operation. Requires x-confirm-action header.",
        tags: ["Chains"],
        headers: ConfirmHeaderSchemaDoc,
        params: IdPathSchemaDoc,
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
        await deps.appContext.chainService.removeChain(params.id);
        await deps.audit(request, {
          action: "chain.delete",
          resourceType: "chain",
          resourceId: params.id,
        });
        reply.send({ data: { deleted: true } });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );

  app.get(
    "/:id/health",
    {
      schema: {
        summary: "Check chain RPC health",
        tags: ["Chains"],
        params: IdPathSchemaDoc,
        response: {
          200: okDataSchema({
            type: "array",
            items: RpcHealthSchemaDoc,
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
        const data = await deps.appContext.chainService.checkRpcHealth(
          params.id,
        );
        reply.send({ data });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );
}
