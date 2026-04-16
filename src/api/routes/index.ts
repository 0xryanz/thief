import type { FastifyInstance } from "fastify";

import type { ApiRouteDeps } from "../helpers.js";
import { registerAccountRoutes } from "./account-routes.js";
import { registerAlertRoutes } from "./alert-routes.js";
import { registerAuditRoutes } from "./audit-routes.js";
import { registerAuthRoutes } from "./auth-routes.js";
import { registerChainRoutes } from "./chain-routes.js";
import { registerScanRoutes } from "./scan-routes.js";
import { registerSweepRoutes } from "./sweep-routes.js";
import { registerSystemRoutes } from "./system-routes.js";
import { registerTokenRoutes } from "./token-routes.js";

export async function registerApiRoutes(
  app: FastifyInstance,
  deps: ApiRouteDeps,
): Promise<void> {
  await registerSystemRoutes(app, deps);

  await app.register(
    async (group) => {
      await registerAuthRoutes(group, deps);
    },
    { prefix: "/api/v1/auth" },
  );

  await app.register(
    async (group) => {
      await registerChainRoutes(group, deps);
    },
    { prefix: "/api/v1/chains" },
  );

  await app.register(
    async (group) => {
      await registerTokenRoutes(group, deps);
    },
    { prefix: "/api/v1/tokens" },
  );

  await app.register(
    async (group) => {
      await registerAccountRoutes(group, deps);
    },
    { prefix: "/api/v1/accounts" },
  );

  await app.register(
    async (group) => {
      await registerScanRoutes(group, deps);
    },
    { prefix: "/api/v1/scan" },
  );

  await app.register(
    async (group) => {
      await registerSweepRoutes(group, deps);
    },
    { prefix: "/api/v1/sweeps" },
  );

  await app.register(
    async (group) => {
      await registerAlertRoutes(group, deps);
    },
    { prefix: "/api/v1/alerts" },
  );

  await app.register(
    async (group) => {
      await registerAuditRoutes(group, deps);
    },
    { prefix: "/api/v1/audit" },
  );
}
