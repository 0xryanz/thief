import type { FastifyInstance } from "fastify";

import type { Env } from "../../config/env.js";
import { isPublicRoute } from "./path-rules.js";

export function registerIpAllowlist(
  app: FastifyInstance,
  env: Env,
): void {
  const allowlist = env.API_IP_ALLOWLIST.split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  app.addHook("onRequest", async (request, reply) => {
    if (isPublicRoute(request.url)) {
      return;
    }

    if (allowlist.length > 0 && !allowlist.includes("*")) {
      if (!allowlist.includes(request.ip)) {
        return reply.code(403).send({
          error: {
            code: "IP_FORBIDDEN",
            message: "IP address is not allowed",
          },
        });
      }
    }

    return;
  });
}
