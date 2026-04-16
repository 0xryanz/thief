import { and, asc, desc, eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import { tokens } from "../../db/schema.js";
import type { TokenRecord, TokenType } from "../../types/domain.js";

export interface AddTokenInput {
  id: string;
  chainId: string;
  symbol: string;
  name: string;
  tokenType: TokenType;
  contractAddress?: string;
  decimals: number;
  minSweepAmount?: string;
  sweepGasLimit?: string;
  enabled?: boolean;
  priority?: number;
}

export interface UpdateTokenInput {
  symbol?: string;
  name?: string;
  tokenType?: TokenType;
  contractAddress?: string | null;
  decimals?: number;
  minSweepAmount?: string;
  sweepGasLimit?: string | null;
  enabled?: boolean;
  priority?: number;
}

export class TokenService {
  async addToken(input: AddTokenInput): Promise<TokenRecord> {
    if (input.tokenType !== "native" && !input.contractAddress) {
      throw new Error("Contract address is required for non-native token");
    }

    await db.insert(tokens).values({
      id: input.id,
      chainId: input.chainId,
      symbol: input.symbol,
      name: input.name,
      tokenType: input.tokenType,
      contractAddress: input.contractAddress ?? null,
      decimals: input.decimals,
      minSweepAmount: input.minSweepAmount ?? "0",
      sweepGasLimit: input.sweepGasLimit ?? null,
      enabled: input.enabled !== false,
      priority: input.priority ?? 10,
      updatedAt: new Date(),
    });

    return this.getTokenById(input.id);
  }

  async listTokens(chainId?: string): Promise<TokenRecord[]> {
    const rows = chainId
      ? await db
          .select()
          .from(tokens)
          .where(eq(tokens.chainId, chainId))
          .orderBy(desc(tokens.priority), asc(tokens.symbol))
      : await db
          .select()
          .from(tokens)
          .orderBy(
            asc(tokens.chainId),
            desc(tokens.priority),
            asc(tokens.symbol),
          );

    return rows.map((row) => this.mapRow(row));
  }

  async listEnabledByChain(chainId: string): Promise<TokenRecord[]> {
    const rows = await db
      .select()
      .from(tokens)
      .where(and(eq(tokens.chainId, chainId), eq(tokens.enabled, true)))
      .orderBy(desc(tokens.priority), asc(tokens.symbol));

    return rows.map((row) => this.mapRow(row));
  }

  async getTokenById(tokenId: string): Promise<TokenRecord> {
    const row = await db
      .select()
      .from(tokens)
      .where(eq(tokens.id, tokenId))
      .limit(1);
    const found = row[0];

    if (!found) {
      throw new Error(`Token not found: ${tokenId}`);
    }

    return this.mapRow(found);
  }

  async updateToken(
    tokenId: string,
    input: UpdateTokenInput,
  ): Promise<TokenRecord> {
    const current = await this.getTokenById(tokenId);

    const payload: Partial<typeof tokens.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (input.symbol !== undefined) payload.symbol = input.symbol;
    if (input.name !== undefined) payload.name = input.name;
    if (input.tokenType !== undefined) payload.tokenType = input.tokenType;
    if (input.contractAddress !== undefined)
      payload.contractAddress = input.contractAddress;
    if (input.decimals !== undefined) payload.decimals = input.decimals;
    if (input.minSweepAmount !== undefined)
      payload.minSweepAmount = input.minSweepAmount;
    if (input.sweepGasLimit !== undefined)
      payload.sweepGasLimit = input.sweepGasLimit;
    if (input.enabled !== undefined) payload.enabled = input.enabled;
    if (input.priority !== undefined) payload.priority = input.priority;

    const finalType = input.tokenType ?? current.tokenType;
    const finalContract = input.contractAddress ?? current.contractAddress;
    if (finalType !== "native" && !finalContract) {
      throw new Error("Contract address is required for non-native token");
    }

    await db.update(tokens).set(payload).where(eq(tokens.id, tokenId));

    return this.getTokenById(tokenId);
  }

  async removeToken(tokenId: string): Promise<void> {
    const result = await db.delete(tokens).where(eq(tokens.id, tokenId));

    if (result.rowCount === 0) {
      throw new Error(`Token not found: ${tokenId}`);
    }
  }

  private mapRow(row: typeof tokens.$inferSelect): TokenRecord {
    return {
      id: row.id,
      chainId: row.chainId,
      symbol: row.symbol,
      name: row.name,
      tokenType: row.tokenType,
      contractAddress: row.contractAddress,
      decimals: row.decimals,
      minSweepAmount: row.minSweepAmount,
      sweepGasLimit: row.sweepGasLimit,
      enabled: row.enabled,
      priority: row.priority,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
