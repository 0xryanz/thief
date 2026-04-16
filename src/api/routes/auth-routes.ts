import type { FastifyInstance } from "fastify";

import { issueJwtToken, type JwtIssueInput } from "../auth.js";
import {
  ApiErrorSchema,
  AuthPrincipalSchemaDoc,
  AuthTokenBodySchemaDoc,
  AuthTokenResponseSchemaDoc,
  okDataSchema,
} from "../docs.js";
import { requireRole, sendError, type ApiRouteDeps } from "../helpers.js";
import { AuthTokenSchema } from "../schemas.js";

export async function registerAuthRoutes(
  app: FastifyInstance,
  deps: ApiRouteDeps,
): Promise<void> {
  app.get(
    "/me",
    {
      schema: {
        summary: "Get authenticated principal",
        description:
          "Returns caller identity derived from API key or JWT token.",
        tags: ["Auth"],
        response: {
          200: okDataSchema(AuthPrincipalSchemaDoc),
          401: ApiErrorSchema,
          403: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      if (!requireRole(request, reply, "read")) {
        return;
      }

      reply.send({ data: request.auth });
    },
  );

  app.post(
    "/token",
    {
      schema: {
        summary: "Issue JWT token",
        description:
          "Admin-only endpoint to issue short-lived JWTs for service principals.",
        tags: ["Auth"],
        body: AuthTokenBodySchemaDoc,
        response: {
          200: AuthTokenResponseSchemaDoc,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        if (!requireRole(request, reply, "admin")) {
          return;
        }

        const parsed = AuthTokenSchema.parse(request.body);
        const tokenInput: JwtIssueInput = {
          subject: parsed.subject,
          role: parsed.role,
        };
        if (parsed.expiresIn !== undefined) {
          tokenInput.expiresIn = parsed.expiresIn as JwtIssueInput["expiresIn"];
        }

        const token = issueJwtToken(tokenInput, deps.env);
        await deps.audit(request, {
          action: "auth.issue_token",
          resourceType: "auth",
          metadata: { subject: parsed.subject, role: parsed.role },
        });

        reply.send({
          data: {
            token,
            tokenType: "Bearer",
            role: parsed.role,
            subject: parsed.subject,
          },
        });
      } catch (error) {
        sendError(reply, error);
      }
    },
  );
}
