import { describe, expect, it, vi } from "vitest";

import { ScanEngine } from "../../src/core/scan/scan-engine.js";
import type { ChainType } from "../../src/types/domain.js";

function createChain(chainType: ChainType, id = `chain-${chainType}`) {
  return {
    id,
    name: `Chain ${chainType}`,
    chainType,
    chainId: 1,
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    rpcEndpoints: [
      {
        url: "http://localhost:8545",
        weight: 1,
        maxRequestsPerSecond: 50,
        isHealthy: true,
        lastCheckedAt: new Date().toISOString(),
      },
    ],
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

describe("ScanEngine chain dispatch", () => {
  it.each([
    ["evm", "scanEvmChain"],
    ["utxo", "scanUtxoChain"],
    ["solana", "scanSolanaChain"],
    ["sui", "scanSuiChain"],
    ["tron", "scanTronChain"],
    ["ton", "scanTonChain"],
  ] as const)("routes %s chain to %s", async (chainType, methodName) => {
    const chainService = {
      getChainById: vi.fn().mockResolvedValue(createChain(chainType, "chain-1")),
      listEnabledChains: vi.fn(),
    };

    const engine = new ScanEngine(
      chainService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const expected = {
      chainId: "chain-1",
      addresses: 0,
      balancesChecked: 0,
      balancesDiscovered: 0,
      sweepsTriggered: 0,
      candidates: [],
    };
    const spy = vi
      .spyOn(engine as never, methodName)
      .mockResolvedValue(expected as never);

    const result = await engine.scanChain("chain-1");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result).toEqual(expected);
  });

  it("aggregates scanOnce totals across enabled chains", async () => {
    const chainService = {
      listEnabledChains: vi.fn().mockResolvedValue([
        createChain("evm", "c1"),
        createChain("sui", "c2"),
      ]),
    };

    const engine = new ScanEngine(
      chainService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const scanChainSpy = vi
      .spyOn(engine, "scanChain")
      .mockResolvedValueOnce({
        chainId: "c1",
        addresses: 2,
        balancesChecked: 4,
        balancesDiscovered: 1,
        sweepsTriggered: 1,
        candidates: [],
      })
      .mockResolvedValueOnce({
        chainId: "c2",
        addresses: 3,
        balancesChecked: 6,
        balancesDiscovered: 2,
        sweepsTriggered: 1,
        candidates: [],
      });

    const result = await engine.scanOnce({ autoSweep: true });
    expect(scanChainSpy).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      chains: 2,
      addresses: 5,
      balancesChecked: 10,
      balancesDiscovered: 3,
      sweepsTriggered: 2,
    });
  });
});
