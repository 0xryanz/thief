import type { FastifyInstance } from "fastify";

import type { Env } from "../../config/env.js";
import { authenticateRequest } from "../auth.js";
import { normalizeHeader } from "../helpers.js";
import { isPublicRoute } from "./path-rules.js";

export function registerAuthGuard(app: FastifyInstance, env: Env): void {
  app.addHook("preHandler", async (request, reply) => {
    if (isPublicRoute(request.url)) {
      return;
    }

    const auth = authenticateRequest(
      {
        authorization: normalizeHeader(request.headers.authorization),
        apiKey: normalizeHeader(
          request.headers["x-api-key"] as string | string[] | undefined,
        ),
      },
      env,
    );

    if (!auth) {
      return reply.code(401).send({
        error: {
          code: "UNAUTHORIZED",
          message: "Invalid API key or JWT token",
        },
      });
    }

    request.auth = auth;
    return;
  });
}
