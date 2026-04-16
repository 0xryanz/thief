import type { FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";

import type { AppContext } from "../app/context.js";
import type { Env } from "../config/env.js";
import { hasRole, type AuthRole } from "./auth.js";

export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface ApiRouteDeps {
  appContext: AppContext;
  env: Env;
  audit: AuditLogger;
}

export type AuditLogger = (
  request: FastifyRequest,
  input: {
    action: string;
    resourceType: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
  },
) => Promise<void>;

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }

  if (error instanceof ZodError) {
    return new ApiError(
      400,
      "VALIDATION_ERROR",
      error.issues.map((issue) => issue.message).join("; "),
    );
  }

  if (error instanceof Error) {
    if (error.message.toLowerCase().includes("not found")) {
      return new ApiError(404, "NOT_FOUND", error.message);
    }

    if (
      error.message.toLowerCase().includes("already") ||
      error.message.toLowerCase().includes("duplicate")
    ) {
      return new ApiError(409, "CONFLICT", error.message);
    }

    return new ApiError(400, "BAD_REQUEST", error.message);
  }

  return new ApiError(500, "INTERNAL_ERROR", "Unexpected error");
}

export function sendError(reply: FastifyReply, error: unknown): void {
  const apiError = toApiError(error);
  reply.code(apiError.statusCode).send({
    error: {
      code: apiError.code,
      message: apiError.message,
    },
  });
}

export function normalizeHeader(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }

  return value;
}

export function requireRole(
  request: FastifyRequest,
  reply: FastifyReply,
  role: AuthRole,
): boolean {
  const auth = request.auth;
  if (!auth) {
    reply.code(401).send({
      error: {
        code: "UNAUTHORIZED",
        message: "Authentication required",
      },
    });
    return false;
  }

  if (!hasRole(auth.role, role)) {
    reply.code(403).send({
      error: {
        code: "FORBIDDEN",
        message: `Role ${role} or higher required`,
      },
    });
    return false;
  }

  return true;
}

export function parsePagination(query: {
  page?: number | undefined;
  pageSize?: number | undefined;
}): {
  page: number;
  pageSize: number;
  offset: number;
} {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? 20;
  return {
    page,
    pageSize,
    offset: (page - 1) * pageSize,
  };
}

export function paginateArray<T>(
  items: T[],
  page: number,
  pageSize: number,
): { data: T[]; total: number; page: number; pageSize: number } {
  const total = items.length;
  const offset = (page - 1) * pageSize;
  return {
    data: items.slice(offset, offset + pageSize),
    total,
    page,
    pageSize,
  };
}

export function requiresConfirmation(
  request: FastifyRequest,
  env: Env,
): boolean {
  const token = normalizeHeader(
    request.headers["x-confirm-action"] as string | string[] | undefined,
  );
  return token === env.ADMIN_CONFIRM_TOKEN;
}

export function createAuditLogger(appContext: AppContext): AuditLogger {
  return async (request, input): Promise<void> => {
    const auth = request.auth;
    const logInput: {
      actor: string;
      action: string;
      resourceType: string;
      ipAddress: string;
      resourceId?: string;
      userAgent?: string;
      metadata?: Record<string, unknown>;
    } = {
      actor: auth?.principal ?? "anonymous",
      action: input.action,
      resourceType: input.resourceType,
      ipAddress: request.ip,
    };

    if (input.resourceId !== undefined) {
      logInput.resourceId = input.resourceId;
    }

    const userAgent = normalizeHeader(request.headers["user-agent"]);
    if (userAgent !== undefined) {
      logInput.userAgent = userAgent;
    }

    if (input.metadata !== undefined) {
      logInput.metadata = input.metadata;
    }

    await appContext.auditService.log(logInput);
  };
}
