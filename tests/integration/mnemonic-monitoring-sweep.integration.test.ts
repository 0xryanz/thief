import { randomUUID } from "node:crypto";

import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { and, desc, eq, sql } from "drizzle-orm";
import { JsonRpcProvider } from "ethers";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { bootstrapDatabase } from "../../src/db/bootstrap.js";
import { closePool, db } from "../../src/db/client.js";
import { schedulerRuns, sweepTransactions } from "../../src/db/schema.js";
import { AccountService } from "../../src/core/account/account-service.js";
import { ChainService } from "../../src/core/chain/chain-service.js";
import { MetricsService } from "../../src/core/monitoring/metrics-service.js";
import { RiskController } from "../../src/core/risk/risk-controller.js";
import { SchedulerStateService } from "../../src/core/scheduler/scheduler-state-service.js";
import { SweepEngine } from "../../src/core/sweep/sweep-engine.js";
import { TokenService } from "../../src/core/token/token-service.js";

async function cleanDatabase(): Promise<void> {
  await db.execute(sql`
    TRUNCATE TABLE
      sweep_transactions,
      scan_records,
      risk_events,
      account_addresses,
      accounts,
      tokens,
      chains,
      alert_channels,
      scheduler_runs,
      scheduler_configs,
      audit_logs
    CASCADE
  `);
}

describe.sequential("integration: mnemonic -> monitoring -> sweep", () => {
  beforeAll(async () => {
    await bootstrapDatabase();
  });

  beforeEach(async () => {
    await cleanDatabase();
  });

  afterAll(async () => {
    await closePool();
  });

  it("imports mnemonic account and runs EVM sweep success/failure paths", async () => {
    const chainService = new ChainService();
    const tokenService = new TokenService();
    const accountService = new AccountService();

    const chainId = `it-evm-${randomUUID()}`;
    const tokenId = `${chainId}-native`;

    await chainService.addChain({
      id: chainId,
      name: "Integration EVM",
      chainType: "evm",
      chainId: 31337,
      nativeSymbol: "ETH",
      rpcEndpoints: [{ url: "http://127.0.0.1:8545" }],
      collectorAddress: "0x000000000000000000000000000000000000dEaD",
      enabled: true,
    });
    await tokenService.addToken({
      id: tokenId,
      chainId,
      symbol: "ETH",
      name: "Ether",
      tokenType: "native",
      decimals: 18,
      minSweepAmount: "0",
      enabled: true,
    });

    const imported = await accountService.importAccount({
      keyType: "mnemonic",
      secret: "test test test test test test test test test test test junk",
      chainIds: [chainId],
      maxAddressCount: 1,
      gapLimit: 20,
    });

    const evmAddress = imported.addresses.find(
      (item) => item.chainId === chainId,
    );
    expect(evmAddress).toBeDefined();

    const sweepEngine = new SweepEngine(
      accountService,
      chainService,
      tokenService,
      {
        getProvider: () => new JsonRpcProvider("http://127.0.0.1:8545"),
      } as never,
      new RiskController(),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const successSpy = vi
      .spyOn(sweepEngine as never, "sweepNative")
      .mockResolvedValue({
        sweepId: "evm-success",
        status: "confirmed",
        txHash: "0xabc",
        amount: "100",
      } as never);

    const success = await sweepEngine.trigger(evmAddress!.id, tokenId);
    expect(success.status).toBe("confirmed");
    expect(success.txHash).toBe("0xabc");

    const firstCall = successSpy.mock.calls[0]?.[0] as
      | { fromAddress: string; signer: { address: string } }
      | undefined;
    expect(firstCall?.fromAddress.toLowerCase()).toBe(
      evmAddress!.address.toLowerCase(),
    );
    expect(firstCall?.signer.address.toLowerCase()).toBe(
      evmAddress!.address.toLowerCase(),
    );

    successSpy.mockRejectedValueOnce(new Error("evm_broadcast_failed"));
    await expect(sweepEngine.trigger(evmAddress!.id, tokenId)).rejects.toThrow(
      "evm_broadcast_failed",
    );
  });

  it("imports TRON account from mnemonic with default derivation path", async () => {
    const chainService = new ChainService();
    const accountService = new AccountService();

    const chainId = `it-tron-${randomUUID()}`;
    await chainService.addChain({
      id: chainId,
      name: "Integration TRON",
      chainType: "tron",
      nativeSymbol: "TRX",
      rpcEndpoints: [{ url: "https://api.trongrid.io" }],
      collectorAddress: "TSvNertptFp25jxtHdq6bUTyNUt3WBxLKg",
      confirmations: 1,
      enabled: true,
    });

    const imported = await accountService.importAccount({
      keyType: "mnemonic",
      secret: "test test test test test test test test test test test junk",
      maxAddressCount: 1,
      gapLimit: 20,
    });

    const tronAddress = imported.addresses.find((item) => item.chainId === chainId);
    expect(tronAddress).toBeDefined();
    expect(tronAddress?.address).toBe("TWer2Ygk5TEheHp3TPuYeqxmB6SsGZmaL6");
    expect(tronAddress?.derivationPath).toBe("m/44'/195'/0'/0/0");
  });

  it("runs TRON sweep for mnemonic account with derived private key", async () => {
    const chainService = new ChainService();
    const tokenService = new TokenService();
    const accountService = new AccountService();

    const chainId = `it-tron-sweep-${randomUUID()}`;
    const tokenId = `${chainId}-native`;
    await chainService.addChain({
      id: chainId,
      name: "Integration TRON Sweep",
      chainType: "tron",
      nativeSymbol: "TRX",
      nativeDecimals: 6,
      rpcEndpoints: [{ url: "https://api.trongrid.io" }],
      collectorAddress: "TSvNertptFp25jxtHdq6bUTyNUt3WBxLKg",
      confirmations: 1,
      enabled: true,
    });
    await tokenService.addToken({
      id: tokenId,
      chainId,
      symbol: "TRX",
      name: "TRON",
      tokenType: "native",
      decimals: 6,
      minSweepAmount: "1",
      enabled: true,
    });

    const imported = await accountService.importAccount({
      keyType: "mnemonic",
      secret: "test test test test test test test test test test test junk",
      chainIds: [chainId],
      maxAddressCount: 1,
    });
    const tronAddress = imported.addresses.find(
      (item) => item.chainId === chainId,
    );
    expect(tronAddress).toBeDefined();

    const mockTronAdapter = {
      sweepNative: vi.fn().mockResolvedValue({
        txHash: "tron-success-hash",
        amount: "100",
        fee: "1",
      }),
      sweepTrc20: vi.fn(),
    };
    const notify = vi.fn().mockResolvedValue(undefined);

    const sweepEngine = new SweepEngine(
      accountService,
      chainService,
      tokenService,
      {} as never,
      new RiskController(),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        notify,
      } as never,
      mockTronAdapter as never,
    );

    const result = await sweepEngine.trigger(tronAddress!.id, tokenId);
    expect(result.status).toBe("confirmed");
    expect(result.txHash).toBe("tron-success-hash");

    const call = mockTronAdapter.sweepNative.mock.calls[0]?.[0] as
      | {
          rpcUrl: string;
          secret: string;
          fromAddress: string;
          collectorAddress: string;
        }
      | undefined;
    expect(call).toBeDefined();
    expect(call?.rpcUrl).toBe("https://api.trongrid.io");
    expect(call?.fromAddress).toBe("TWer2Ygk5TEheHp3TPuYeqxmB6SsGZmaL6");
    expect(call?.collectorAddress).toBe("TSvNertptFp25jxtHdq6bUTyNUt3WBxLKg");
    expect(call?.secret).toBe(
      "0x15f0bbb1774be40b7a8d7965d637f324bda2f711fc5726a3dcc19585c6950954",
    );
    expect(notify).toHaveBeenCalled();
  });

  it("covers other-chain sweep success and failure (Sui)", async () => {
    const chainService = new ChainService();
    const tokenService = new TokenService();
    const accountService = new AccountService();

    const chainId = `it-sui-${randomUUID()}`;
    const tokenId = `${chainId}-native`;
    await chainService.addChain({
      id: chainId,
      name: "Integration Sui",
      chainType: "sui",
      nativeSymbol: "SUI",
      nativeDecimals: 9,
      rpcEndpoints: [{ url: "https://fullnode.mainnet.sui.io:443" }],
      collectorAddress:
        "0x0000000000000000000000000000000000000000000000000000000000000001",
      confirmations: 1,
      enabled: true,
    });
    await tokenService.addToken({
      id: tokenId,
      chainId,
      symbol: "SUI",
      name: "Sui",
      tokenType: "native",
      decimals: 9,
      minSweepAmount: "1",
      enabled: true,
    });

    const keypair = Ed25519Keypair.generate();
    const imported = await accountService.importAccount({
      keyType: "private_key",
      secret: keypair.getSecretKey(),
      chainIds: [chainId],
    });
    const suiAddress = imported.addresses.find(
      (item) => item.chainId === chainId,
    );
    expect(suiAddress).toBeDefined();

    const mockSuiAdapter = {
      sweepNative: vi
        .fn()
        .mockResolvedValueOnce({
          txHash: "sui-success-hash",
          amount: "12345",
          fee: "42",
        })
        .mockResolvedValueOnce({
          skipped: true,
          amount: "0",
          reason: "insufficient_balance_for_fee",
        }),
    };

    const sweepEngine = new SweepEngine(
      accountService,
      chainService,
      tokenService,
      {} as never,
      new RiskController(),
      {} as never,
      {} as never,
      mockSuiAdapter as never,
      {} as never,
      {
        notify: vi.fn().mockResolvedValue(undefined),
      } as never,
    );

    const success = await sweepEngine.trigger(suiAddress!.id, tokenId);
    expect(success.status).toBe("confirmed");
    expect(success.txHash).toBe("sui-success-hash");

    const failed = await sweepEngine.trigger(suiAddress!.id, tokenId);
    expect(failed.status).toBe("gas_insufficient");

    const persisted = await db
      .select()
      .from(sweepTransactions)
      .where(
        and(
          eq(sweepTransactions.accountAddressId, suiAddress!.id),
          eq(sweepTransactions.tokenId, tokenId),
        ),
      )
      .orderBy(desc(sweepTransactions.createdAt));

    expect(persisted).toHaveLength(2);
    expect(persisted[0]?.status).toBe("gas_insufficient");
    expect(persisted[1]?.status).toBe("confirmed");
  });

  it("records monitoring metrics for bullmq scheduler success and failure", async () => {
    const metricsService = new MetricsService();
    const stateService = new SchedulerStateService();

    const successRunId = await stateService.createRun({
      mode: "bullmq",
      triggerType: "manual",
    });
    await stateService.completeRun(successRunId, {
      status: "success",
      metrics: {
        chains: 2,
        addresses: 5,
        balancesChecked: 10,
        balancesDiscovered: 3,
        sweepsTriggered: 2,
      },
    });
    metricsService.incSchedulerRun({
      mode: "bullmq",
      status: "success",
      trigger: "manual",
    });

    const failedRunId = await stateService.createRun({
      mode: "bullmq",
      triggerType: "manual",
    });
    await stateService.completeRun(failedRunId, {
      status: "failed",
      errorMessage: "scan_failed",
    });
    metricsService.incSchedulerRun({
      mode: "bullmq",
      status: "failed",
      trigger: "manual",
    });

    const metrics = await metricsService.renderMetrics();
    expect(metrics).toContain("sweeper_scheduler_runs_total");
    expect(metrics).toContain('mode="bullmq",status="success",trigger="manual"');
    expect(metrics).toContain('mode="bullmq",status="failed",trigger="manual"');

    const runs = await db.select().from(schedulerRuns);
    expect(runs.some((run) => run.status === "success")).toBe(true);
    expect(runs.some((run) => run.status === "failed")).toBe(true);
  });
});
