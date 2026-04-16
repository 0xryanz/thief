import { migrate } from "drizzle-orm/node-postgres/migrator";

import { db } from "./client.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function bootstrapDatabase(): Promise<void> {
  const maxAttempts = 10;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await migrate(db, {
        migrationsFolder: "drizzle",
      });
      return;
    } catch (error) {
      lastError = error;
      if (attempt === maxAttempts) {
        break;
      }

      await sleep(500 * attempt);
    }
  }

  throw lastError;
}
