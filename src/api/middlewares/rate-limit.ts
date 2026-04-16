import type { FastifyInstance } from "fastify";

import type { Env } from "../../config/env.js";
import { isPublicRoute } from "./path-rules.js";

export function registerRateLimit(app: FastifyInstance, env: Env): void {
  const rateMap = new Map<string, { windowStart: number; count: number }>();

  app.addHook("preHandler", async (request, reply) => {
    if (isPublicRoute(request.url)) {
      return;
    }

    const now = Date.now();
    const key = request.ip;
    const current = rateMap.get(key);
    if (!current || now - current.windowStart >= env.API_RATE_LIMIT_WINDOW_MS) {
      rateMap.set(key, { windowStart: now, count: 1 });
      return;
    }

    current.count += 1;
    if (current.count > env.API_RATE_LIMIT_MAX) {
      return reply.code(429).send({
        error: {
          code: "RATE_LIMITED",
          message: "Too many requests",
        },
      });
    }

    rateMap.set(key, current);
    return;
  });
}
