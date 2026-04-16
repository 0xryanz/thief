import { describe, expect, it, vi } from "vitest";

import { ChainService } from "../../src/core/chain/chain-service.js";

function uniqueId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
}

describe("ChainService", () => {
  it("filters only enabled EVM chains", async () => {
    const service = new ChainService({ notify: vi.fn() } as never);
    vi.spyOn(service, "listEnabledChains").mockResolvedValue([
      {
        id: "evm-1",
        chainType: "evm",
      },
      {
        id: "sol-1",
        chainType: "solana",
      },
      {
        id: "sui-1",
        chainType: "sui",
      },
    ] as never);

    const result = await service.listEnabledEvmChains();
    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe("evm-1");
  });

  it("enforces endpoint token-bucket in pickHealthyRpc", async () => {
    const service = new ChainService({ notify: vi.fn() } as never);
    const chainId = uniqueId("rate");
    vi.spyOn(service, "getChainById").mockResolvedValue({
      id: chainId,
      name: "Rate Test",
      chainType: "evm",
      chainId: 1,
      nativeSymbol: "ETH",
      nativeDecimals: 18,
      rpcEndpoints: [
        {
          url: "http://rpc-one.local",
          isHealthy: true,
          weight: 1,
          maxRequestsPerSecond: 1,
          lastCheckedAt: new Date().toISOString(),
        },
      ],
      explorerUrl: null,
      confirmations: 1,
      scanIntervalMs: 1000,
      gasStrategy: "eip1559",
      collectorAddress: "0x000000000000000000000000000000000000dEaD",
      minSweepWei: "0",
      enabled: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as never);

    const first = await service.pickHealthyRpc(chainId);
    expect(first).toBe("http://rpc-one.local");

    await expect(service.pickHealthyRpc(chainId)).rejects.toThrow(
      "No RPC endpoint currently available",
    );
  });

  it("marks endpoint unhealthy after repeated failures and healthy on recovery", async () => {
    const service = new ChainService({ notify: vi.fn() } as never);
    const chainId = uniqueId("cooldown");
    const rpcUrl = "http://rpc-cooldown.local";

    const markSpy = vi
      .spyOn(service, "markRpcHealth")
      .mockResolvedValue(undefined);

    const threshold = (service as unknown as { env: { RPC_FAILURE_THRESHOLD: number } }).env
      .RPC_FAILURE_THRESHOLD;

    for (let i = 0; i < threshold; i += 1) {
      await service.reportRpcFailure(chainId, rpcUrl);
    }

    expect(markSpy).toHaveBeenCalledWith(chainId, rpcUrl, false);

    markSpy.mockClear();
    await service.reportRpcSuccess(chainId, rpcUrl);
    expect(markSpy).toHaveBeenCalledWith(chainId, rpcUrl, true);
  });
});
