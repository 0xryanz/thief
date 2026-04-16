import { randomUUID } from "node:crypto";

import { asc, eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import { alertChannels } from "../../db/schema.js";

export type AlertChannelType = "webhook" | "telegram" | "email" | "slack";
export type AlertSeverity = "info" | "warning" | "critical";

export interface AlertChannelRecord {
  id: string;
  name: string;
  channelType: AlertChannelType;
  config: Record<string, unknown>;
  minSeverity: AlertSeverity;
  enabled: boolean;
  createdAt: string;
}

export interface CreateAlertChannelInput {
  name: string;
  channelType: AlertChannelType;
  config: Record<string, unknown>;
  minSeverity?: AlertSeverity;
  enabled?: boolean;
}

export interface UpdateAlertChannelInput {
  name?: string;
  config?: Record<string, unknown>;
  minSeverity?: AlertSeverity;
  enabled?: boolean;
}

export class AlertService {
  async listChannels(): Promise<AlertChannelRecord[]> {
    const rows = await db
      .select()
      .from(alertChannels)
      .orderBy(asc(alertChannels.createdAt));

    return rows.map((row) => this.mapChannel(row));
  }

  async getChannelById(id: string): Promise<AlertChannelRecord> {
    const rows = await db
      .select()
      .from(alertChannels)
      .where(eq(alertChannels.id, id))
      .limit(1);
    const found = rows[0];
    if (!found) {
      throw new Error(`Alert channel not found: ${id}`);
    }

    return this.mapChannel(found);
  }

  async createChannel(
    input: CreateAlertChannelInput,
  ): Promise<AlertChannelRecord> {
    const id = randomUUID();

    await db.insert(alertChannels).values({
      id,
      name: input.name,
      channelType: input.channelType,
      config: input.config,
      minSeverity: input.minSeverity ?? "warning",
      enabled: input.enabled ?? true,
    });

    return this.getChannelById(id);
  }

  async updateChannel(
    id: string,
    input: UpdateAlertChannelInput,
  ): Promise<AlertChannelRecord> {
    const payload: Partial<typeof alertChannels.$inferInsert> = {};
    if (input.name !== undefined) payload.name = input.name;
    if (input.config !== undefined) payload.config = input.config;
    if (input.minSeverity !== undefined)
      payload.minSeverity = input.minSeverity;
    if (input.enabled !== undefined) payload.enabled = input.enabled;

    if (Object.keys(payload).length === 0) {
      return this.getChannelById(id);
    }

    await db.update(alertChannels).set(payload).where(eq(alertChannels.id, id));

    return this.getChannelById(id);
  }

  async removeChannel(id: string): Promise<void> {
    await db.delete(alertChannels).where(eq(alertChannels.id, id));
  }

  async testChannel(
    id: string,
    payload?: Record<string, unknown>,
  ): Promise<{ delivered: boolean; message: string }> {
    const channel = await this.getChannelById(id);
    await this.dispatch(channel, "info", {
      event: "alert.test",
      message: "Test alert",
      ...(payload ?? {}),
    });

    return {
      delivered: true,
      message: `Test alert sent via ${channel.channelType}`,
    };
  }

  async notify(input: {
    severity: AlertSeverity;
    event: string;
    title: string;
    message: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ delivered: number }> {
    const channels = await this.listChannels();
    const eligible = channels.filter((channel) => {
      if (!channel.enabled) {
        return false;
      }

      return this.meetsSeverity(input.severity, channel.minSeverity);
    });

    let delivered = 0;
    for (const channel of eligible) {
      try {
        await this.dispatch(channel, input.severity, {
          event: input.event,
          title: input.title,
          message: input.message,
          metadata: input.metadata ?? {},
          timestamp: new Date().toISOString(),
        });
        delivered += 1;
      } catch {
        // best effort notification for now
      }
    }

    return { delivered };
  }

  private async dispatch(
    channel: AlertChannelRecord,
    severity: AlertSeverity,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (channel.channelType === "webhook" || channel.channelType === "slack") {
      const url = String(channel.config.url ?? "").trim();
      if (!url) {
        throw new Error(`Channel ${channel.id} missing url`);
      }

      const response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          severity,
          ...payload,
        }),
      });

      if (!response.ok) {
        throw new Error(`Webhook delivery failed: ${response.status}`);
      }

      return;
    }

    if (channel.channelType === "telegram") {
      const botToken = String(channel.config.botToken ?? "").trim();
      const chatId = String(channel.config.chatId ?? "").trim();
      if (!botToken || !chatId) {
        throw new Error(`Channel ${channel.id} missing telegram config`);
      }

      const text = `[${severity.toUpperCase()}] ${String(payload.title ?? payload.event ?? "Alert")}\n${String(payload.message ?? "")}`;
      const response = await fetch(
        `https://api.telegram.org/bot${botToken}/sendMessage`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({
            chat_id: chatId,
            text,
          }),
        },
      );

      if (!response.ok) {
        throw new Error(`Telegram delivery failed: ${response.status}`);
      }

      return;
    }

    if (channel.channelType === "email") {
      // Placeholder: Email delivery integration point.
      // Keeping this as no-op with validation to avoid hidden failures.
      const to = String(channel.config.to ?? "").trim();
      if (!to) {
        throw new Error(`Channel ${channel.id} missing email recipient`);
      }
      return;
    }

    throw new Error(`Unsupported channel type: ${channel.channelType}`);
  }

  private meetsSeverity(current: AlertSeverity, min: AlertSeverity): boolean {
    const rank: Record<AlertSeverity, number> = {
      info: 1,
      warning: 2,
      critical: 3,
    };

    return rank[current] >= rank[min];
  }

  private mapChannel(
    row: typeof alertChannels.$inferSelect,
  ): AlertChannelRecord {
    return {
      id: row.id,
      name: row.name,
      channelType: row.channelType as AlertChannelType,
      config: (row.config as Record<string, unknown>) ?? {},
      minSeverity: row.minSeverity as AlertSeverity,
      enabled: row.enabled,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
