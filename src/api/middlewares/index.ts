import type { FastifyInstance } from "fastify";

import type { Env } from "../../config/env.js";
import { registerAuthGuard } from "./auth-guard.js";
import { registerIpAllowlist } from "./ip-allowlist.js";
import { registerRateLimit } from "./rate-limit.js";

export function registerApiMiddlewares(
  app: FastifyInstance,
  env: Env,
): void {
  registerIpAllowlist(app, env);
  registerRateLimit(app, env);
  registerAuthGuard(app, env);
}
