import { describe, expect, it } from "vitest";

import { seedDefaultChains } from "../../src/app/default-chain-seed.js";
import type { AddChainInput } from "../../src/core/chain/chain-service.js";
import type { AddTokenInput } from "../../src/core/token/token-service.js";

function createMockAppContext() {
  const chains = new Map<string, AddChainInput>();
  const tokens = new Map<string, AddTokenInput>();
  const channels = new Map<string, { name: string }>();
  let schedulerConfig: {
    id: string;
    mode: "bullmq";
    enabled: boolean;
    intervalMs: number;
    autoSweep: boolean;
  } | null = null;

  const deps = {
    schedulerStateService: {
      async getConfig(): Promise<typeof schedulerConfig> {
        return schedulerConfig;
      },
      async upsertConfig(input: {
        id?: string;
        mode: "bullmq";
        enabled: boolean;
        intervalMs: number;
        autoSweep: boolean;
      }): Promise<NonNullable<typeof schedulerConfig>> {
        schedulerConfig = {
          id: input.id ?? "scan",
          mode: input.mode,
          enabled: input.enabled,
          intervalMs: input.intervalMs,
          autoSweep: input.autoSweep,
        };
        return schedulerConfig;
      },
    },
    env: {
      DEFAULT_SCAN_INTERVAL_MS: 30_000,
    },
  };

  return {
    chains,
    tokens,
    channels,
    deps,
    appContext: {
      chainService: {
        async getChainById(chainId: string): Promise<AddChainInput> {
          const found = chains.get(chainId);
          if (!found) {
            throw new Error(`Chain not found: ${chainId}`);
          }
          return found;
        },
        async addChain(input: AddChainInput): Promise<AddChainInput> {
          chains.set(input.id, input);
          return input;
        },
      },
      tokenService: {
        async getTokenById(tokenId: string): Promise<AddTokenInput> {
          const found = tokens.get(tokenId);
          if (!found) {
            throw new Error(`Token not found: ${tokenId}`);
          }
          return found;
        },
        async addToken(input: AddTokenInput): Promise<AddTokenInput> {
          tokens.set(input.id, input);
          return input;
        },
      },
      alertService: {
        async listChannels(): Promise<Array<{ name: string }>> {
          return Array.from(channels.values());
        },
        async createChannel(input: { name: string }): Promise<{ name: string }> {
          channels.set(input.name, { name: input.name });
          return { name: input.name };
        },
      },
    },
  };
}

describe("seedDefaultChains", () => {
  it("seeds all requested default chains and is idempotent", async () => {
    const { appContext, chains, tokens, channels, deps } = createMockAppContext();

    const first = await seedDefaultChains(appContext as never, deps as never);
    expect(first.chainsCreated).toBe(16);
    expect(first.tokensCreated).toBe(32);
    expect(first.schedulerConfigsCreated).toBe(1);
    expect(first.alertChannelsCreated).toBe(4);

    const expectedChainIds = [
      "ethereum-mainnet",
      "optimism",
      "arbitrum-one",
      "avalanche-c",
      "polygon",
      "bnb-chain",
      "base",
      "hyper-evm",
      "blast",
      "gnosis",
      "monad",
      "bitcoin-mainnet",
      "solana-mainnet",
      "ton-mainnet",
      "tron-mainnet",
      "sui-mainnet",
    ];
    expect(Array.from(chains.keys()).sort()).toEqual(expectedChainIds.sort());

    const second = await seedDefaultChains(appContext as never, deps as never);
    expect(second.chainsCreated).toBe(0);
    expect(second.tokensCreated).toBe(0);
    expect(second.schedulerConfigsCreated).toBe(0);
    expect(second.alertChannelsCreated).toBe(0);

    expect(chains.size).toBe(16);
    expect(tokens.size).toBe(32);
    expect(channels.size).toBe(4);
  });

  it("creates default presets with safe collector placeholders", async () => {
    const { appContext, chains, deps } = createMockAppContext();
    await seedDefaultChains(appContext as never, deps as never);

    for (const chain of chains.values()) {
      expect(chain.collectorAddress.length).toBeGreaterThan(0);
    }

    const sui = chains.get("sui-mainnet");
    expect(sui?.chainType).toBe("sui");
    expect(sui?.nativeSymbol).toBe("SUI");

    const hasUtxo = Array.from(chains.values()).some(
      (chain) => chain.chainType === "utxo",
    );
    const hasSolana = Array.from(chains.values()).some(
      (chain) => chain.chainType === "solana",
    );
    const hasTon = Array.from(chains.values()).some(
      (chain) => chain.chainType === "ton",
    );
    const hasTron = Array.from(chains.values()).some(
      (chain) => chain.chainType === "tron",
    );
    expect(hasUtxo).toBe(true);
    expect(hasSolana).toBe(true);
    expect(hasTon).toBe(true);
    expect(hasTron).toBe(true);
  });
});
