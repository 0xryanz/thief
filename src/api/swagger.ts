import type { FastifyInstance } from "fastify";
import fastifySwagger from "@fastify/swagger";
import fastifySwaggerUi from "@fastify/swagger-ui";

import type { Env } from "../config/env.js";

function resolveTag(url: string): string {
  if (url.startsWith("/api/v1/auth")) return "Auth";
  if (url.startsWith("/api/v1/chains")) return "Chains";
  if (url.startsWith("/api/v1/tokens")) return "Tokens";
  if (url.startsWith("/api/v1/accounts")) return "Accounts";
  if (url.startsWith("/api/v1/scan")) return "Scan";
  if (url.startsWith("/api/v1/sweeps")) return "Sweeps";
  if (url.startsWith("/api/v1/alerts")) return "Alerts";
  if (url.startsWith("/api/v1/audit")) return "Audit";
  return "System";
}

export async function registerSwagger(
  app: FastifyInstance,
  env: Env,
): Promise<void> {
  await app.register(fastifySwagger, {
    openapi: {
      info: {
        title: "thief API",
        description:
          "Unified application API for scanning, sweeping, scheduling, and risk operations.",
        version: "1.0.0",
      },
      servers: [
        {
          url: `http://127.0.0.1:${env.API_PORT}`,
          description: "Local development",
        },
      ],
      tags: [
        { name: "System" },
        { name: "Auth" },
        { name: "Chains" },
        { name: "Tokens" },
        { name: "Accounts" },
        { name: "Scan" },
        { name: "Sweeps" },
        { name: "Alerts" },
        { name: "Audit" },
      ],
      components: {
        securitySchemes: {
          apiKeyAuth: {
            type: "apiKey",
            in: "header",
            name: "x-api-key",
          },
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "JWT",
          },
        },
      },
    },
    transform: ({ schema, url }) => {
      const normalized = { ...(schema ?? {}) } as Record<string, unknown>;

      if (!Array.isArray(normalized.tags) || normalized.tags.length === 0) {
        normalized.tags = [resolveTag(url)];
      }

      if (url.startsWith("/api/v1/") && normalized.security === undefined) {
        normalized.security = [{ apiKeyAuth: [] }, { bearerAuth: [] }];
      }

      return {
        schema: normalized,
        url,
      };
    },
  });

  await app.register(fastifySwaggerUi, {
    routePrefix: "/docs",
    uiConfig: {
      docExpansion: "list",
      deepLinking: true,
    },
    staticCSP: true,
    transformSpecificationClone: true,
  });
}
