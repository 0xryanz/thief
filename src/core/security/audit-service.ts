import { randomUUID } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import { auditLogs } from "../../db/schema.js";

export interface AuditLogRecord {
  id: string;
  actor: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export class AuditService {
  async log(input: {
    actor: string;
    action: string;
    resourceType: string;
    resourceId?: string;
    ipAddress?: string;
    userAgent?: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    await db.insert(auditLogs).values({
      id: randomUUID(),
      actor: input.actor,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      metadata: input.metadata ?? null,
    });
  }

  async list(input?: {
    actor?: string;
    action?: string;
    limit?: number;
    offset?: number;
  }): Promise<AuditLogRecord[]> {
    const whereParts = [];
    if (input?.actor) {
      whereParts.push(eq(auditLogs.actor, input.actor));
    }
    if (input?.action) {
      whereParts.push(eq(auditLogs.action, input.action));
    }

    const query = db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(input?.limit ?? 100)
      .offset(input?.offset ?? 0);

    const rows =
      whereParts.length > 0
        ? await query.where(and(...whereParts))
        : await query;

    return rows.map((row) => ({
      id: row.id,
      actor: row.actor,
      action: row.action,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      metadata: (row.metadata as Record<string, unknown> | null) ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
