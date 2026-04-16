import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const EnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .default("postgresql://postgres:postgres@localhost:5432/sweeper"),
  MASTER_KEY: z.string().optional(),
  LOG_LEVEL: z
    .enum(["debug", "info", "warn", "error", "fatal"])
    .default("info"),
  API_PORT: z.coerce.number().int().positive().default(3000),
  API_KEY: z.string().min(1).default("dev-api-key"),
  API_KEY_ROLE: z.enum(["admin", "operator", "read"]).default("admin"),
  API_IP_ALLOWLIST: z.string().default("*"),
  API_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  API_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  ADMIN_CONFIRM_TOKEN: z.string().min(1).default("CONFIRM"),
  JWT_SECRET: z
    .string()
    .min(16)
    .default("change-this-jwt-secret-in-production"),
  JWT_ISSUER: z.string().min(1).default("blockchain-sweeper"),
  JWT_AUDIENCE: z.string().min(1).default("blockchain-sweeper-api"),
  DEFAULT_SCAN_INTERVAL_MS: z.coerce.number().int().positive().default(30000),
  SCAN_BATCH_SIZE: z.coerce.number().int().positive().max(1000).default(500),
  SCAN_RPC_CONCURRENCY: z.coerce.number().int().positive().default(20),
  RPC_FAILURE_THRESHOLD: z.coerce.number().int().positive().default(5),
  RPC_COOLDOWN_MS: z.coerce.number().int().positive().default(300000),
  REDIS_URL: z.string().default("redis://127.0.0.1:6379"),
  SCAN_QUEUE_NAME: z.string().default("sweeper-scan"),
  SWEEP_QUEUE_NAME: z.string().default("sweeper-sweep"),
  DLQ_QUEUE_NAME: z.string().default("sweeper-dlq"),
  BULLMQ_SCAN_ATTEMPTS: z.coerce.number().int().positive().default(5),
  BULLMQ_SWEEP_ATTEMPTS: z.coerce.number().int().positive().default(5),
  BULLMQ_BACKOFF_MS: z.coerce.number().int().positive().default(1000),
  BULLMQ_SCAN_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(1),
  BULLMQ_SWEEP_WORKER_CONCURRENCY: z.coerce
    .number()
    .int()
    .positive()
    .default(5),
});

export type Env = z.infer<typeof EnvSchema>;

let cachedEnv: Env | undefined;

export function getEnv(): Env {
  if (!cachedEnv) {
    cachedEnv = EnvSchema.parse(process.env);
  }
  return cachedEnv;
}
