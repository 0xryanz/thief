import pino, { type LoggerOptions } from "pino";

import { getEnv } from "../config/env.js";

const env = getEnv();
const serviceName = "thief";

function extractMessage(args: unknown[]): string | undefined {
  const first = args[0];
  if (typeof first === "string") {
    return first;
  }

  const second = args[1];
  if (typeof second === "string") {
    return second;
  }

  return undefined;
}

export function buildLoggerOptions(
  extraBindings?: Record<string, string | number | boolean>,
): LoggerOptions {
  return {
    level: env.LOG_LEVEL,
    messageKey: "message",
    timestamp: pino.stdTimeFunctions.isoTime,
    mixin: () => extraBindings ?? {},
    formatters: {
      level: (label) => ({ level: label }),
      bindings: (bindings) => ({
        // service: serviceName,
        // environment: process.env.NODE_ENV ?? "development",
        // host: bindings.hostname,
        // pid: bindings.pid,
      }),
    },
    hooks: {
      logMethod(args, method): void {
        const message = extractMessage(args);
        if (message?.startsWith("Server listening at ")) {
          return;
        }

        method.apply(this, args);
      },
    },
    redact: {
      paths: [
        "secret",
        "mnemonic",
        "privateKey",
        "encryptedKey",
        "key_iv",
        "key_tag",
        "headers.authorization",
        "headers.x-api-key",
      ],
      censor: "[REDACTED]",
    },
  };
}

export const logger = pino(buildLoggerOptions());
