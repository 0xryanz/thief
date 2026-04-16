import { randomUUID } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import { schedulerConfigs, schedulerRuns } from "../../db/schema.js";
import type { ScanOnceResult } from "../scan/scan-engine.js";
import type {
  SchedulerMode,
  SchedulerRunStatus,
  SchedulerTriggerType,
} from "../../types/domain.js";

export const SCAN_SCHEDULER_ID = "scan";

export interface SchedulerConfigState {
  id: string;
  mode: SchedulerMode;
  enabled: boolean;
  intervalMs: number;
  autoSweep: boolean;
  startedAt: string | null;
  updatedAt: string;
}

export interface SchedulerRunState {
  id: string;
  schedulerId: string;
  mode: SchedulerMode;
  triggerType: SchedulerTriggerType;
  status: SchedulerRunStatus;
  errorMessage: string | null;
  metrics: ScanOnceResult | null;
  startedAt: string;
  finishedAt: string | null;
}

export class SchedulerStateService {
  async upsertConfig(input: {
    id?: string;
    mode: SchedulerMode;
    enabled: boolean;
    intervalMs: number;
    autoSweep: boolean;
    startedAt?: Date | null;
  }): Promise<SchedulerConfigState> {
    const id = input.id ?? SCAN_SCHEDULER_ID;
    const startedAt = input.enabled ? (input.startedAt ?? new Date()) : null;

    await db
      .insert(schedulerConfigs)
      .values({
        id,
        mode: input.mode,
        enabled: input.enabled,
        intervalMs: input.intervalMs,
        autoSweep: input.autoSweep,
        startedAt,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: schedulerConfigs.id,
        set: {
          mode: input.mode,
          enabled: input.enabled,
          intervalMs: input.intervalMs,
          autoSweep: input.autoSweep,
          startedAt,
          updatedAt: new Date(),
        },
      });

    const next = await this.getConfig(id);
    if (!next) {
      throw new Error("Failed to persist scheduler config");
    }

    return next;
  }

  async getConfig(
    id = SCAN_SCHEDULER_ID,
  ): Promise<SchedulerConfigState | null> {
    const rows = await db
      .select()
      .from(schedulerConfigs)
      .where(eq(schedulerConfigs.id, id))
      .limit(1);
    const row = rows[0];
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      mode: row.mode,
      enabled: row.enabled,
      intervalMs: row.intervalMs,
      autoSweep: row.autoSweep,
      startedAt: row.startedAt ? row.startedAt.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async createRun(input: {
    schedulerId?: string;
    mode: SchedulerMode;
    triggerType: SchedulerTriggerType;
  }): Promise<string> {
    const runId = randomUUID();
    await db.insert(schedulerRuns).values({
      id: runId,
      schedulerId: input.schedulerId ?? SCAN_SCHEDULER_ID,
      mode: input.mode,
      triggerType: input.triggerType,
      status: "running",
      startedAt: new Date(),
    });

    return runId;
  }

  async completeRun(
    runId: string,
    input: {
      status: SchedulerRunStatus;
      errorMessage?: string;
      metrics?: ScanOnceResult;
    },
  ): Promise<void> {
    await db
      .update(schedulerRuns)
      .set({
        status: input.status,
        errorMessage: input.errorMessage ?? null,
        metrics: input.metrics ?? null,
        finishedAt: new Date(),
      })
      .where(eq(schedulerRuns.id, runId));
  }

  async getLatestRun(
    schedulerId = SCAN_SCHEDULER_ID,
    mode?: SchedulerMode,
  ): Promise<SchedulerRunState | null> {
    const conditions = [eq(schedulerRuns.schedulerId, schedulerId)];
    if (mode) {
      conditions.push(eq(schedulerRuns.mode, mode));
    }

    const rows = await db
      .select()
      .from(schedulerRuns)
      .where(and(...conditions))
      .orderBy(desc(schedulerRuns.startedAt))
      .limit(1);

    const row = rows[0];
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      schedulerId: row.schedulerId,
      mode: row.mode,
      triggerType: row.triggerType,
      status: row.status,
      errorMessage: row.errorMessage,
      metrics: (row.metrics as ScanOnceResult | null) ?? null,
      startedAt: row.startedAt.toISOString(),
      finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    };
  }

  async getLatestRunByStatus(
    status: SchedulerRunStatus,
    schedulerId = SCAN_SCHEDULER_ID,
    mode?: SchedulerMode,
  ): Promise<SchedulerRunState | null> {
    const conditions = [
      eq(schedulerRuns.schedulerId, schedulerId),
      eq(schedulerRuns.status, status),
    ];
    if (mode) {
      conditions.push(eq(schedulerRuns.mode, mode));
    }

    const rows = await db
      .select()
      .from(schedulerRuns)
      .where(and(...conditions))
      .orderBy(desc(schedulerRuns.startedAt))
      .limit(1);

    const row = rows[0];
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      schedulerId: row.schedulerId,
      mode: row.mode,
      triggerType: row.triggerType,
      status: row.status,
      errorMessage: row.errorMessage,
      metrics: (row.metrics as ScanOnceResult | null) ?? null,
      startedAt: row.startedAt.toISOString(),
      finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    };
  }
}
