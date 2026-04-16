import { asc, eq } from "drizzle-orm";
import { JsonRpcProvider } from "ethers";
import { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";

import { getEnv } from "../../config/env.js";
import { db } from "../../db/client.js";
import { chains } from "../../db/schema.js";
import { AlertService } from "../alert/alert-service.js";
import type {
  ChainRecord,
  ChainType,
  GasPriceStrategy,
  RpcEndpoint,
} from "../../types/domain.js";

export interface AddChainInput {
  id: string;
  name: string;
  chainType: ChainType;
  chainId?: number;
  nativeSymbol: string;
  nativeDecimals?: number;
  rpcEndpoints: Array<Pick<RpcEndpoint, "url">>;
  explorerUrl?: string;
  confirmations?: number;
  scanIntervalMs?: number;
  gasStrategy?: GasPriceStrategy;
  collectorAddress: string;
  minSweepWei?: string;
  enabled?: boolean;
}

export interface UpdateChainInput {
  name?: string;
  chainType?: ChainType;
  chainId?: number | null;
  nativeSymbol?: string;
  nativeDecimals?: number;
  rpcEndpoints?: Array<Pick<RpcEndpoint, "url">>;
  explorerUrl?: string | null;
  confirmations?: number;
  scanIntervalMs?: number;
  gasStrategy?: GasPriceStrategy;
  collectorAddress?: string;
  minSweepWei?: string;
  enabled?: boolean;
}

export interface RpcHealthStatus {
  url: string;
  isHealthy: boolean;
  latencyMs: number;
  blockNumber: number | null;
  errorMessage: string | null;
  checkedAt: string;
}

interface EndpointRuntimeState {
  failures: number;
  cooldownUntil: number;
  tokens: number;
  lastRefillAt: number;
}

export class ChainService {
  private static readonly endpointRuntime = new Map<
    string,
    EndpointRuntimeState
  >();

  private readonly env = getEnv();

  constructor(private readonly alertService = new AlertService()) {}

  async addChain(input: AddChainInput): Promise<ChainRecord> {
    if (input.rpcEndpoints.length === 0) {
      throw new Error("At least one RPC endpoint is required");
    }

    const now = new Date().toISOString();
    const rpcEndpoints: RpcEndpoint[] = input.rpcEndpoints.map((endpoint) => ({
      url: endpoint.url,
      weight: 1,
      maxRequestsPerSecond: 50,
      isHealthy: true,
      lastCheckedAt: now,
    }));

    await db.insert(chains).values({
      id: input.id,
      name: input.name,
      chainType: input.chainType,
      chainId: input.chainId ?? null,
      nativeSymbol: input.nativeSymbol,
      nativeDecimals: input.nativeDecimals ?? 18,
      rpcEndpoints,
      explorerUrl: input.explorerUrl ?? null,
      confirmations: input.confirmations ?? 12,
      scanIntervalMs: input.scanIntervalMs ?? 30000,
      gasStrategy: input.gasStrategy ?? "eip1559",
      collectorAddress: input.collectorAddress,
      minSweepWei: input.minSweepWei ?? "0",
      enabled: input.enabled !== false,
      updatedAt: new Date(),
    });

    return this.getChainById(input.id);
  }

  async listChains(): Promise<ChainRecord[]> {
    const rows = await db.select().from(chains).orderBy(asc(chains.id));
    return rows.map((row) => this.mapRow(row));
  }

  async listEnabledChains(): Promise<ChainRecord[]> {
    const rows = await db
      .select()
      .from(chains)
      .where(eq(chains.enabled, true))
      .orderBy(asc(chains.id));
    return rows.map((row) => this.mapRow(row));
  }

  async updateChain(
    chainId: string,
    input: UpdateChainInput,
  ): Promise<ChainRecord> {
    await this.getChainById(chainId);

    const payload: Partial<typeof chains.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (input.name !== undefined) payload.name = input.name;
    if (input.chainType !== undefined) payload.chainType = input.chainType;
    if (input.chainId !== undefined) payload.chainId = input.chainId;
    if (input.nativeSymbol !== undefined)
      payload.nativeSymbol = input.nativeSymbol;
    if (input.nativeDecimals !== undefined)
      payload.nativeDecimals = input.nativeDecimals;
    if (input.explorerUrl !== undefined)
      payload.explorerUrl = input.explorerUrl;
    if (input.confirmations !== undefined)
      payload.confirmations = input.confirmations;
    if (input.scanIntervalMs !== undefined)
      payload.scanIntervalMs = input.scanIntervalMs;
    if (input.gasStrategy !== undefined)
      payload.gasStrategy = input.gasStrategy;
    if (input.collectorAddress !== undefined)
      payload.collectorAddress = input.collectorAddress;
    if (input.minSweepWei !== undefined)
      payload.minSweepWei = input.minSweepWei;
    if (input.enabled !== undefined) payload.enabled = input.enabled;
    if (input.rpcEndpoints !== undefined) {
      const now = new Date().toISOString();
      payload.rpcEndpoints = input.rpcEndpoints.map((endpoint) => ({
        url: endpoint.url,
        weight: 1,
        maxRequestsPerSecond: 50,
        isHealthy: true,
        lastCheckedAt: now,
      }));
    }

    await db.update(chains).set(payload).where(eq(chains.id, chainId));

    return this.getChainById(chainId);
  }

  async removeChain(chainId: string): Promise<void> {
    const result = await db.delete(chains).where(eq(chains.id, chainId));

    if (result.rowCount === 0) {
      throw new Error(`Chain not found: ${chainId}`);
    }
  }

  async listEnabledEvmChains(): Promise<ChainRecord[]> {
    const allEnabled = await this.listEnabledChains();
    return allEnabled.filter((chain) => chain.chainType === "evm");
  }

  async getChainById(chainId: string): Promise<ChainRecord> {
    const row = await db
      .select()
      .from(chains)
      .where(eq(chains.id, chainId))
      .limit(1);
    const found = row[0];
    if (!found) {
      throw new Error(`Chain not found: ${chainId}`);
    }
    return this.mapRow(found);
  }

  async pickHealthyRpc(chainId: string): Promise<string> {
    const chain = await this.getChainById(chainId);
    if (chain.rpcEndpoints.length === 0) {
      throw new Error(`No RPC endpoints configured for chain: ${chainId}`);
    }

    const now = Date.now();
    const healthyCandidates = chain.rpcEndpoints.filter(
      (endpoint) =>
        endpoint.isHealthy &&
        this.canConsumeRateToken(chain.id, endpoint, now) &&
        !this.isCoolingDown(chain.id, endpoint.url, now),
    );

    const fallbackCandidates = chain.rpcEndpoints.filter(
      (endpoint) =>
        this.canConsumeRateToken(chain.id, endpoint, now) &&
        !this.isCoolingDown(chain.id, endpoint.url, now),
    );

    const candidates =
      healthyCandidates.length > 0 ? healthyCandidates : fallbackCandidates;
    if (candidates.length === 0) {
      throw new Error(
        `No RPC endpoint currently available for chain: ${chainId}`,
      );
    }

    const picked = this.pickByWeight(candidates);
    if (!picked) {
      throw new Error(
        `No RPC endpoint currently available for chain: ${chainId}`,
      );
    }

    this.consumeRateToken(chain.id, picked, now);
    return picked.url;
  }

  async reportRpcSuccess(chainId: string, rpcUrl: string): Promise<void> {
    const state = this.getRuntimeState(chainId, rpcUrl, 50);
    const shouldMarkHealthy = state.cooldownUntil > 0;
    state.failures = 0;
    state.cooldownUntil = 0;

    if (shouldMarkHealthy) {
      await this.markRpcHealth(chainId, rpcUrl, true);
    }
  }

  async reportRpcFailure(chainId: string, rpcUrl: string): Promise<void> {
    const state = this.getRuntimeState(chainId, rpcUrl, 50);
    state.failures += 1;

    if (state.failures >= this.env.RPC_FAILURE_THRESHOLD) {
      state.cooldownUntil = Date.now() + this.env.RPC_COOLDOWN_MS;
      state.failures = 0;
      await this.markRpcHealth(chainId, rpcUrl, false);
    }
  }

  async markRpcHealth(
    chainId: string,
    rpcUrl: string,
    healthy: boolean,
  ): Promise<void> {
    const chain = await this.getChainById(chainId);
    const now = new Date().toISOString();
    const next = chain.rpcEndpoints.map((endpoint) =>
      endpoint.url === rpcUrl
        ? {
            ...endpoint,
            isHealthy: healthy,
            lastCheckedAt: now,
          }
        : endpoint,
    );

    await db
      .update(chains)
      .set({
        rpcEndpoints: next,
        updatedAt: new Date(),
      })
      .where(eq(chains.id, chainId));
  }

  async checkRpcHealth(chainId: string): Promise<RpcHealthStatus[]> {
    const chain = await this.getChainById(chainId);

    const statuses: RpcHealthStatus[] = [];
    const now = new Date().toISOString();

    for (const endpoint of chain.rpcEndpoints) {
      const startedAt = Date.now();

      try {
        const blockNumber = await this.probeEndpoint(
          chain.chainType,
          endpoint.url,
        );

        statuses.push({
          url: endpoint.url,
          isHealthy: true,
          latencyMs: Date.now() - startedAt,
          blockNumber,
          errorMessage: null,
          checkedAt: now,
        });

        const state = this.getRuntimeState(
          chain.id,
          endpoint.url,
          endpoint.maxRequestsPerSecond,
        );
        state.failures = 0;
        state.cooldownUntil = 0;
      } catch (error) {
        statuses.push({
          url: endpoint.url,
          isHealthy: false,
          latencyMs: Date.now() - startedAt,
          blockNumber: null,
          errorMessage:
            error instanceof Error ? error.message : "unknown_error",
          checkedAt: now,
        });

        const state = this.getRuntimeState(
          chain.id,
          endpoint.url,
          endpoint.maxRequestsPerSecond,
        );
        state.failures += 1;
        if (state.failures >= this.env.RPC_FAILURE_THRESHOLD) {
          state.cooldownUntil = Date.now() + this.env.RPC_COOLDOWN_MS;
          state.failures = 0;
        }
      }
    }

    const nextEndpoints = chain.rpcEndpoints.map((endpoint) => {
      const status = statuses.find((item) => item.url === endpoint.url);
      if (!status) {
        return endpoint;
      }

      return {
        ...endpoint,
        isHealthy: status.isHealthy,
        lastCheckedAt: status.checkedAt,
      };
    });

    await db
      .update(chains)
      .set({
        rpcEndpoints: nextEndpoints,
        updatedAt: new Date(),
      })
      .where(eq(chains.id, chain.id));

    if (statuses.length > 0 && statuses.every((status) => !status.isHealthy)) {
      await this.alertService.notify({
        severity: "critical",
        event: "rpc.unhealthy",
        title: `All RPC endpoints unhealthy: ${chain.id}`,
        message: `All configured RPC endpoints are unhealthy for chain ${chain.id}`,
        metadata: {
          chainId: chain.id,
          statuses,
        },
      });
    }

    return statuses;
  }

  private getRuntimeState(
    chainId: string,
    rpcUrl: string,
    maxRps: number,
  ): EndpointRuntimeState {
    const key = `${chainId}:${rpcUrl}`;
    const existing = ChainService.endpointRuntime.get(key);
    if (existing) {
      return existing;
    }

    const now = Date.now();
    const created: EndpointRuntimeState = {
      failures: 0,
      cooldownUntil: 0,
      tokens: maxRps,
      lastRefillAt: now,
    };
    ChainService.endpointRuntime.set(key, created);
    return created;
  }

  private isCoolingDown(chainId: string, rpcUrl: string, now: number): boolean {
    const key = `${chainId}:${rpcUrl}`;
    const state = ChainService.endpointRuntime.get(key);
    return Boolean(state && state.cooldownUntil > now);
  }

  private refillTokens(
    state: EndpointRuntimeState,
    maxRps: number,
    now: number,
  ): void {
    const elapsedSec = Math.max(0, now - state.lastRefillAt) / 1000;
    if (elapsedSec <= 0) {
      return;
    }

    state.tokens = Math.min(maxRps, state.tokens + elapsedSec * maxRps);
    state.lastRefillAt = now;
  }

  private canConsumeRateToken(
    chainId: string,
    endpoint: RpcEndpoint,
    now: number,
  ): boolean {
    const maxRps = Math.max(1, endpoint.maxRequestsPerSecond);
    const state = this.getRuntimeState(chainId, endpoint.url, maxRps);
    this.refillTokens(state, maxRps, now);
    return state.tokens >= 1;
  }

  private consumeRateToken(
    chainId: string,
    endpoint: RpcEndpoint,
    now: number,
  ): void {
    const maxRps = Math.max(1, endpoint.maxRequestsPerSecond);
    const state = this.getRuntimeState(chainId, endpoint.url, maxRps);
    this.refillTokens(state, maxRps, now);
    state.tokens = Math.max(0, state.tokens - 1);
  }

  private pickByWeight(endpoints: RpcEndpoint[]): RpcEndpoint | null {
    if (endpoints.length === 0) {
      return null;
    }

    const totalWeight = endpoints.reduce(
      (sum, endpoint) => sum + Math.max(1, endpoint.weight),
      0,
    );
    let cursor = Math.floor(Math.random() * totalWeight);

    for (const endpoint of endpoints) {
      cursor -= Math.max(1, endpoint.weight);
      if (cursor < 0) {
        return endpoint;
      }
    }

    return endpoints[0] ?? null;
  }

  private async probeEndpoint(
    chainType: ChainType,
    endpointUrl: string,
  ): Promise<number | null> {
    if (chainType === "evm") {
      const provider = new JsonRpcProvider(endpointUrl);
      return provider.getBlockNumber();
    }

    if (chainType === "utxo") {
      const response = await fetch(
        `${endpointUrl.replace(/\/$/, "")}/blocks/tip/height`,
      );
      if (!response.ok) {
        throw new Error(`UTXO health check failed: ${response.status}`);
      }
      const text = (await response.text()).trim();
      const value = Number(text);
      if (!Number.isFinite(value)) {
        throw new Error("UTXO health check returned invalid height");
      }
      return value;
    }

    if (chainType === "solana") {
      const response = await fetch(endpointUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getSlot",
        }),
      });

      if (!response.ok) {
        throw new Error(`Solana health check failed: ${response.status}`);
      }

      const payload = (await response.json()) as {
        result?: number;
        error?: { message?: string };
      };
      if (payload.error) {
        throw new Error(payload.error.message ?? "Solana RPC error");
      }

      if (typeof payload.result !== "number") {
        throw new Error("Solana health check returned invalid slot");
      }

      return payload.result;
    }

    if (chainType === "sui") {
      const normalized = endpointUrl.toLowerCase();
      const network: "mainnet" | "testnet" | "devnet" | "localnet" =
        normalized.includes("localhost") || normalized.includes("127.0.0.1")
          ? "localnet"
          : normalized.includes("devnet")
            ? "devnet"
            : normalized.includes("testnet")
              ? "testnet"
              : "mainnet";
      const client = new SuiJsonRpcClient({ url: endpointUrl, network });
      const latestCheckpoint = await client.getLatestCheckpointSequenceNumber();
      const parsed = Number(latestCheckpoint);
      if (!Number.isFinite(parsed)) {
        throw new Error("Sui health check returned invalid checkpoint");
      }

      return parsed;
    }

    if (chainType === "tron") {
      const response = await fetch(`${endpointUrl.replace(/\/$/, "")}/wallet/getnowblock`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({}),
      });

      if (!response.ok) {
        throw new Error(`TRON health check failed: ${response.status}`);
      }

      const payload = (await response.json()) as {
        block_header?: { raw_data?: { number?: number } };
        Error?: string;
      };
      if (payload.Error) {
        throw new Error(payload.Error);
      }

      const number = payload.block_header?.raw_data?.number;
      if (typeof number !== "number") {
        throw new Error("TRON health check returned invalid block number");
      }

      return number;
    }

    const response = await fetch(endpointUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getMasterchainInfo",
        params: {},
      }),
    });

    if (!response.ok) {
      throw new Error(`TON health check failed: ${response.status}`);
    }

    const payload = (await response.json()) as {
      result?: { last?: { seqno?: number } };
      error?: { message?: string };
    };
    if (payload.error) {
      throw new Error(payload.error.message ?? "TON RPC error");
    }

    return payload.result?.last?.seqno ?? null;
  }

  private mapRow(row: typeof chains.$inferSelect): ChainRecord {
    return {
      id: row.id,
      name: row.name,
      chainType: row.chainType,
      chainId: row.chainId,
      nativeSymbol: row.nativeSymbol,
      nativeDecimals: row.nativeDecimals,
      rpcEndpoints: row.rpcEndpoints,
      explorerUrl: row.explorerUrl,
      confirmations: row.confirmations,
      scanIntervalMs: row.scanIntervalMs,
      gasStrategy: row.gasStrategy,
      collectorAddress: row.collectorAddress,
      minSweepWei: row.minSweepWei,
      enabled: row.enabled,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
