import { randomUUID } from "node:crypto";

import { desc, eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import { accounts, riskEvents } from "../../db/schema.js";
import type { RiskStatus } from "../../types/domain.js";
import { AlertService } from "../alert/alert-service.js";

const SCORE_MIN = 0;
const SCORE_MAX = 100;

function clampScore(score: number): number {
  return Math.max(SCORE_MIN, Math.min(SCORE_MAX, score));
}

function resolveStatus(
  nextScore: number,
  currentStatus: RiskStatus,
): RiskStatus {
  if (currentStatus === "blacklisted") {
    return currentStatus;
  }

  if (nextScore < 30) {
    return "suspended";
  }

  if (nextScore < 70) {
    return "degraded";
  }

  return "active";
}

interface RiskUpdateResult {
  accountId: string;
  scoreBefore: number;
  scoreAfter: number;
  statusBefore: RiskStatus;
  statusAfter: RiskStatus;
  failureCount: number;
}

export interface RiskOverview {
  accountId: string;
  riskScore: number;
  riskStatus: RiskStatus;
  failureCount: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  recentEvents: Array<{
    id: string;
    eventType: string;
    scoreDelta: number;
    scoreAfter: number;
    description: string | null;
    createdAt: string;
  }>;
}

export class RiskController {
  constructor(private readonly alertService = new AlertService()) {}

  async recordSweepSuccess(
    accountId: string,
    metadata?: Record<string, unknown>,
  ): Promise<RiskUpdateResult> {
    const payload: Parameters<RiskController["applyRiskEvent"]>[0] = {
      accountId,
      eventType: "sweep_success",
      scoreDelta: 5,
      description: "Sweep completed successfully",
      failureDelta: -1,
      markSuccess: true,
    };

    if (metadata) {
      payload.metadata = metadata;
    }

    return this.applyRiskEvent(payload);
  }

  async recordSweepFailure(
    accountId: string,
    reason: string,
    metadata?: Record<string, unknown>,
  ): Promise<RiskUpdateResult> {
    const payload: Parameters<RiskController["applyRiskEvent"]>[0] = {
      accountId,
      eventType: "sweep_failed",
      scoreDelta: -10,
      description: reason,
      failureDelta: 1,
      markFailure: true,
    };

    if (metadata) {
      payload.metadata = metadata;
    }

    return this.applyRiskEvent(payload);
  }

  async recordDecryptFailure(
    accountId: string,
    reason: string,
  ): Promise<RiskUpdateResult> {
    return this.applyRiskEvent({
      accountId,
      eventType: "decrypt_failed",
      scoreDelta: -20,
      description: reason,
      metadata: { reason },
      failureDelta: 1,
      markFailure: true,
    });
  }

  async restoreAccount(
    accountId: string,
    actor: string,
  ): Promise<RiskUpdateResult> {
    return this.applyRiskEvent({
      accountId,
      eventType: "manual_restore",
      scoreDelta: 100,
      description: `Restored by ${actor}`,
      metadata: { actor },
      resetScore: true,
      resetFailureCount: true,
      forceStatus: "active",
      markSuccess: true,
    });
  }

  async getRiskOverview(accountId: string): Promise<RiskOverview> {
    const accountRows = await db
      .select()
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .limit(1);

    const account = accountRows[0];
    if (!account) {
      throw new Error(`Account not found: ${accountId}`);
    }

    const events = await db
      .select({
        id: riskEvents.id,
        eventType: riskEvents.eventType,
        scoreDelta: riskEvents.scoreDelta,
        scoreAfter: riskEvents.scoreAfter,
        description: riskEvents.description,
        createdAt: riskEvents.createdAt,
      })
      .from(riskEvents)
      .where(eq(riskEvents.accountId, accountId))
      .orderBy(desc(riskEvents.createdAt))
      .limit(20);

    return {
      accountId: account.id,
      riskScore: account.riskScore,
      riskStatus: account.riskStatus,
      failureCount: account.failureCount,
      lastSuccessAt: account.lastSuccessAt
        ? account.lastSuccessAt.toISOString()
        : null,
      lastFailureAt: account.lastFailureAt
        ? account.lastFailureAt.toISOString()
        : null,
      recentEvents: events.map((event) => ({
        id: event.id,
        eventType: event.eventType,
        scoreDelta: event.scoreDelta,
        scoreAfter: event.scoreAfter,
        description: event.description,
        createdAt: event.createdAt.toISOString(),
      })),
    };
  }

  private async applyRiskEvent(input: {
    accountId: string;
    eventType: string;
    scoreDelta: number;
    description: string;
    metadata?: Record<string, unknown>;
    failureDelta?: number;
    resetScore?: boolean;
    resetFailureCount?: boolean;
    forceStatus?: RiskStatus;
    markSuccess?: boolean;
    markFailure?: boolean;
  }): Promise<RiskUpdateResult> {
    const result = await db.transaction(async (tx) => {
      const accountRows = await tx
        .select()
        .from(accounts)
        .where(eq(accounts.id, input.accountId))
        .limit(1);

      const account = accountRows[0];
      if (!account) {
        throw new Error(`Account not found: ${input.accountId}`);
      }

      const scoreBefore = account.riskScore;
      const statusBefore = account.riskStatus;
      const failureBefore = account.failureCount;

      let nextScore = input.resetScore
        ? SCORE_MAX
        : clampScore(scoreBefore + input.scoreDelta);
      let nextFailureCount = input.resetFailureCount
        ? 0
        : Math.max(0, failureBefore + (input.failureDelta ?? 0));

      if (input.failureDelta === 1 && nextFailureCount === 5) {
        nextScore = clampScore(nextScore - 50);
      }

      const nextStatus =
        input.forceStatus ?? resolveStatus(nextScore, statusBefore);

      await tx
        .update(accounts)
        .set({
          riskScore: nextScore,
          riskStatus: nextStatus,
          failureCount: nextFailureCount,
          lastSuccessAt: input.markSuccess ? new Date() : account.lastSuccessAt,
          lastFailureAt: input.markFailure ? new Date() : account.lastFailureAt,
          updatedAt: new Date(),
        })
        .where(eq(accounts.id, input.accountId));

      await tx.insert(riskEvents).values({
        id: randomUUID(),
        accountId: input.accountId,
        eventType: input.eventType,
        scoreDelta: input.resetScore
          ? SCORE_MAX - scoreBefore
          : input.scoreDelta,
        scoreAfter: nextScore,
        description: input.description,
        metadata: input.metadata ?? {},
      });

      return {
        accountId: input.accountId,
        scoreBefore,
        scoreAfter: nextScore,
        statusBefore,
        statusAfter: nextStatus,
        failureCount: nextFailureCount,
      };
    });

    await this.notifyStatusChange({
      accountId: result.accountId,
      statusBefore: result.statusBefore,
      statusAfter: result.statusAfter,
      scoreAfter: result.scoreAfter,
    });

    return result;
  }

  private async notifyStatusChange(input: {
    accountId: string;
    statusBefore: RiskStatus;
    statusAfter: RiskStatus;
    scoreAfter: number;
  }): Promise<void> {
    if (input.statusBefore === input.statusAfter) {
      return;
    }

    const event =
      input.statusAfter === "degraded"
        ? "account.degraded"
        : input.statusAfter === "suspended"
          ? "account.suspended"
          : input.statusAfter === "blacklisted"
            ? "security.anomaly"
            : "account.restored";

    const severity =
      input.statusAfter === "suspended" || input.statusAfter === "blacklisted"
        ? "critical"
        : "warning";

    await this.alertService.notify({
      severity,
      event,
      title: `Account risk status changed: ${input.statusBefore} -> ${input.statusAfter}`,
      message: `Account ${input.accountId} risk status changed to ${input.statusAfter}`,
      metadata: {
        accountId: input.accountId,
        statusBefore: input.statusBefore,
        statusAfter: input.statusAfter,
        scoreAfter: input.scoreAfter,
      },
    });
  }
}
