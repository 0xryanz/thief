import { describe, expect, it, vi } from "vitest";

import { SweepEngine } from "../../src/core/sweep/sweep-engine.js";
import type { ChainType } from "../../src/types/domain.js";

function createChain(chainType: ChainType) {
  return {
    id: "chain-1",
    name: "test",
    chainType,
    chainId: 1,
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    rpcEndpoints: [],
    explorerUrl: null,
    confirmations: 1,
    scanIntervalMs: 1000,
    gasStrategy: "eip1559" as const,
    collectorAddress: "0x000000000000000000000000000000000000dEaD",
    minSweepWei: "0",
    enabled: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function createEngineForDispatch(chainType: ChainType): SweepEngine {
  const accountService = {
    getAddressById: vi.fn().mockResolvedValue({
      id: "addr-1",
      accountId: "acct-1",
      chainId: "chain-1",
      address: "0xabc",
      derivationPath: null,
      scanEnabled: true,
      lastScannedAt: null,
      totalSweptAmount: "0",
      sweepCount: 0,
    }),
  };

  const chainService = {
    getChainById: vi.fn().mockResolvedValue(createChain(chainType)),
  };

  const tokenService = {
    getTokenById: vi.fn().mockResolvedValue({
      id: "token-1",
      chainId: "chain-1",
      symbol: "ETH",
      name: "Ether",
      tokenType: "native",
      contractAddress: null,
      decimals: 18,
      minSweepAmount: "0",
      sweepGasLimit: null,
      enabled: true,
      priority: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
  };

  return new SweepEngine(
    accountService as never,
    chainService as never,
    tokenService as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe("SweepEngine chain dispatch", () => {
  it.each([
    ["utxo", "triggerUtxoSweep"],
    ["solana", "triggerSolanaSweep"],
    ["tron", "triggerTronSweep"],
    ["ton", "triggerTonSweep"],
    ["sui", "triggerSuiSweep"],
  ] as const)("routes %s chain to %s", async (chainType, methodName) => {
    const engine = createEngineForDispatch(chainType);
    const expected = {
      sweepId: `${chainType}-sweep`,
      status: "skipped",
      amount: "0",
    };

    const spy = vi
      .spyOn(engine as never, methodName)
      .mockResolvedValue(expected as never);

    const result = await engine.trigger("addr-1", "token-1");
    expect(spy).toHaveBeenCalledWith("chain-1", "addr-1", "token-1");
    expect(result).toEqual(expected);
  });

  it("rejects when token and account chains mismatch", async () => {
    const accountService = {
      getAddressById: vi.fn().mockResolvedValue({
        id: "addr-1",
        accountId: "acct-1",
        chainId: "chain-A",
        address: "0xabc",
        derivationPath: null,
        scanEnabled: true,
        lastScannedAt: null,
        totalSweptAmount: "0",
        sweepCount: 0,
      }),
    };

    const tokenService = {
      getTokenById: vi.fn().mockResolvedValue({
        id: "token-1",
        chainId: "chain-B",
        symbol: "ETH",
        name: "Ether",
        tokenType: "native",
        contractAddress: null,
        decimals: 18,
        minSweepAmount: "0",
        sweepGasLimit: null,
        enabled: true,
        priority: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
    };

    const engine = new SweepEngine(
      accountService as never,
      {} as never,
      tokenService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(engine.trigger("addr-1", "token-1")).rejects.toThrow(
      "does not belong to address chain",
    );
  });
});
