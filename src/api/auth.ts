import { timingSafeEqual } from "node:crypto";

import jwt, { type JwtPayload, type SignOptions } from "jsonwebtoken";
import { z } from "zod";

import type { Env } from "../config/env.js";

export type AuthRole = "admin" | "operator" | "read";

export interface AuthContext {
  authType: "api_key" | "jwt";
  principal: string;
  role: AuthRole;
}

const JwtClaimsSchema = z.object({
  sub: z.string().min(1),
  role: z.enum(["admin", "operator", "read"]),
});

export interface JwtIssueInput {
  subject: string;
  role: AuthRole;
  expiresIn?: SignOptions["expiresIn"];
}

function safeEqualString(a: string, b: string): boolean {
  const aBuffer = Buffer.from(a);
  const bBuffer = Buffer.from(b);

  if (aBuffer.length !== bBuffer.length) {
    return false;
  }

  return timingSafeEqual(aBuffer, bBuffer);
}

function parseBearerToken(authorization: string | undefined): string | null {
  if (!authorization) {
    return null;
  }

  const [scheme, token] = authorization.split(" ");
  if (!scheme || !token) {
    return null;
  }

  if (scheme.toLowerCase() !== "bearer") {
    return null;
  }

  return token;
}

export function verifyJwtToken(token: string, env: Env): AuthContext {
  const verified = jwt.verify(token, env.JWT_SECRET, {
    algorithms: ["HS256"],
    audience: env.JWT_AUDIENCE,
    issuer: env.JWT_ISSUER,
  }) as JwtPayload;

  const claims = JwtClaimsSchema.parse(verified);

  return {
    authType: "jwt",
    principal: claims.sub,
    role: claims.role,
  };
}

export function authenticateRequest(
  headers: {
    authorization: string | undefined;
    apiKey: string | undefined;
  },
  env: Env,
): AuthContext | null {
  if (headers.apiKey && safeEqualString(headers.apiKey, env.API_KEY)) {
    return {
      authType: "api_key",
      principal: "api-key",
      role: env.API_KEY_ROLE,
    };
  }

  const token = parseBearerToken(headers.authorization);
  if (!token) {
    return null;
  }

  try {
    return verifyJwtToken(token, env);
  } catch {
    return null;
  }
}

const ROLE_WEIGHT: Record<AuthRole, number> = {
  read: 1,
  operator: 2,
  admin: 3,
};

export function hasRole(
  currentRole: AuthRole,
  requiredRole: AuthRole,
): boolean {
  return ROLE_WEIGHT[currentRole] >= ROLE_WEIGHT[requiredRole];
}

export function issueJwtToken(input: JwtIssueInput, env: Env): string {
  const payload = {
    sub: input.subject,
    role: input.role,
  };

  const options: SignOptions = {
    algorithm: "HS256",
    audience: env.JWT_AUDIENCE,
    issuer: env.JWT_ISSUER,
  };

  options.expiresIn = input.expiresIn ?? "1h";

  return jwt.sign(payload, env.JWT_SECRET, options);
}
