import { randomUUID } from "node:crypto";

import { desc, eq } from "drizzle-orm";

import { EvmAdapter } from "../../adapters/evm/evm-adapter.js";
import { SolanaAdapter } from "../../adapters/solana/solana-adapter.js";
import { TronAdapter } from "../../adapters/tron/tron-adapter.js";
import { SuiAdapter } from "../../adapters/sui/sui-adapter.js";
import { TonAdapter } from "../../adapters/ton/ton-adapter.js";
import { UtxoAdapter } from "../../adapters/utxo/utxo-adapter.js";
import { getEnv } from "../../config/env.js";
import { db } from "../../db/client.js";
import { scanRecords } from "../../db/schema.js";
import { logger } from "../../lib/logger.js";
import type { ChainRecord, TokenRecord } from "../../types/domain.js";
import {
  AccountService,
  type AccountAddressRecord,
} from "../account/account-service.js";
import { ChainService } from "../chain/chain-service.js";
import { SweepEngine } from "../sweep/sweep-engine.js";
import { TokenService } from "../token/token-service.js";

export interface ScanOnceResult {
  chains: number;
  addresses: number;
  balancesChecked: number;
  balancesDiscovered: number;
  sweepsTriggered: number;
}

export interface SweepCandidate {
  chainId: string;
  accountAddressId: string;
  tokenId: string;
}

export interface ScanChainResult {
  chainId: string;
  addresses: number;
  balancesChecked: number;
  balancesDiscovered: number;
  sweepsTriggered: number;
  candidates: SweepCandidate[];
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency: number,
): Promise<T[]> {
  if (tasks.length === 0) {
    return [];
  }

  const results: T[] = [];
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, tasks.length));

  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= tasks.length) {
        return;
      }

      const task = tasks[index];
      if (!task) {
        continue;
      }

      results[index] = await task();
    }
  });

  await Promise.all(workers);
  return results;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export class ScanEngine {
  private readonly env = getEnv();

  constructor(
    private readonly chainService = new ChainService(),
    private readonly tokenService = new TokenService(),
    private readonly accountService = new AccountService(),
    private readonly sweepEngine = new SweepEngine(),
    private readonly evmAdapter = new EvmAdapter(),
    private readonly utxoAdapter = new UtxoAdapter(),
    private readonly solanaAdapter = new SolanaAdapter(),
    private readonly suiAdapter = new SuiAdapter(),
    private readonly tonAdapter = new TonAdapter(),
    private readonly tronAdapter = new TronAdapter(),
  ) {}

  async scanOnce(options?: { autoSweep?: boolean }): Promise<ScanOnceResult> {
    const autoSweep = options?.autoSweep ?? false;
    const chains = await this.chainService.listEnabledChains();

    logger.info(
      {
        chainCount: chains.length,
        autoSweep,
      },
      "scan cycle started",
    );

    if (chains.length === 0) {
      logger.warn(
        "scan cycle skipped because no enabled chains are configured",
      );
    }

    const result: ScanOnceResult = {
      chains: chains.length,
      addresses: 0,
      balancesChecked: 0,
      balancesDiscovered: 0,
      sweepsTriggered: 0,
    };

    for (const chain of chains) {
      const chainResult = await this.scanChain(chain.id, { autoSweep });
      logger.info(
        {
          chainId: chain.id,
          chainType: chain.chainType,
          addresses: chainResult.addresses,
          balancesChecked: chainResult.balancesChecked,
          balancesDiscovered: chainResult.balancesDiscovered,
          sweepsTriggered: chainResult.sweepsTriggered,
          discoveredButNotSwept:
            chainResult.balancesDiscovered - chainResult.sweepsTriggered,
          autoSweep,
        },
        "scan chain completed",
      );
      result.addresses += chainResult.addresses;
      result.balancesChecked += chainResult.balancesChecked;
      result.balancesDiscovered += chainResult.balancesDiscovered;
      result.sweepsTriggered += chainResult.sweepsTriggered;
    }

    logger.info(
      {
        chainCount: result.chains,
        addresses: result.addresses,
        balancesChecked: result.balancesChecked,
        balancesDiscovered: result.balancesDiscovered,
        sweepsTriggered: result.sweepsTriggered,
        discoveredButNotSwept:
          result.balancesDiscovered - result.sweepsTriggered,
        autoSweep,
      },
      "scan cycle finished",
    );

    return result;
  }

  async scanChain(
    chainId: string,
    options?: {
      autoSweep?: boolean;
      onDiscoveredBalance?: (candidate: SweepCandidate) => Promise<void>;
    },
  ): Promise<ScanChainResult> {
    const chain = await this.chainService.getChainById(chainId);
    if (chain.chainType === "evm") {
      return this.scanEvmChain(chain, options);
    }

    if (chain.chainType === "utxo") {
      return this.scanUtxoChain(chain, options);
    }

    if (chain.chainType === "solana") {
      return this.scanSolanaChain(chain, options);
    }

    if (chain.chainType === "sui") {
      return this.scanSuiChain(chain, options);
    }

    if (chain.chainType === "tron") {
      return this.scanTronChain(chain, options);
    }

    return this.scanTonChain(chain, options);
  }

  private async scanEvmChain(
    chain: ChainRecord,
    options?: {
      autoSweep?: boolean;
      onDiscoveredBalance?: (candidate: SweepCandidate) => Promise<void>;
    },
  ): Promise<ScanChainResult> {
    const latestBlock = await this.withRpcFailover(chain, (rpcUrl) =>
      this.evmAdapter.getLatestBlockNumber(rpcUrl),
    );
    const tokens = await this.tokenService.listEnabledByChain(chain.id);
    const addresses = await this.accountService.listScannableAddressesByChain(
      chain.id,
    );

    const result: ScanChainResult = {
      chainId: chain.id,
      addresses: addresses.length,
      balancesChecked: 0,
      balancesDiscovered: 0,
      sweepsTriggered: 0,
      candidates: [],
    };

    if (addresses.length === 0 || tokens.length === 0) {
      logger.info(
        {
          chainId: chain.id,
          chainType: chain.chainType,
          addressCount: addresses.length,
          tokenCount: tokens.length,
        },
        "scan skipped due to missing addresses or enabled tokens",
      );
      return result;
    }

    if (await this.shouldSkipByLatestBlock(chain.id, latestBlock)) {
      return result;
    }

    const batchSize = this.env.SCAN_BATCH_SIZE;
    for (const token of tokens) {
      const chunks = chunkArray(addresses, batchSize);
      const tasks = chunks.map((chunk) => async () => {
        let balances: Map<string, bigint>;
        try {
          balances = await this.fetchEvmBalances(
            chain,
            token,
            chunk.map((item) => item.address),
          );
        } catch (error) {
          logger.error(
            {
              chainId: chain.id,
              tokenId: token.id,
              error,
            },
            "batch balance query failed",
          );
          return {
            checked: 0,
            discovered: 0,
            sweepsTriggered: 0,
            candidates: [],
          };
        }

        let checked = 0;
        let discovered = 0;
        let sweepsTriggered = 0;
        const candidates: SweepCandidate[] = [];

        for (const addressRecord of chunk) {
          const balance = balances.get(addressRecord.address) ?? 0n;
          const persistInput: {
            chain: ChainRecord;
            addressRecord: AccountAddressRecord;
            token: TokenRecord;
            balance: bigint;
            blockNumber: number;
            options?: {
              autoSweep?: boolean;
              onDiscoveredBalance?: (
                candidate: SweepCandidate,
              ) => Promise<void>;
            };
          } = {
            chain,
            addressRecord,
            token,
            balance,
            blockNumber: latestBlock,
          };
          if (options !== undefined) {
            persistInput.options = options;
          }

          const processed =
            await this.persistBalanceAndHandleSweep(persistInput);

          checked += 1;
          discovered += processed.discovered;
          sweepsTriggered += processed.sweepsTriggered;
          candidates.push(...processed.candidates);
        }

        return { checked, discovered, sweepsTriggered, candidates };
      });

      const outcomes = await runWithConcurrency(
        tasks,
        this.env.SCAN_RPC_CONCURRENCY,
      );
      for (const outcome of outcomes) {
        result.balancesChecked += outcome.checked;
        result.balancesDiscovered += outcome.discovered;
        result.sweepsTriggered += outcome.sweepsTriggered;
        result.candidates.push(...outcome.candidates);
      }
    }

    await this.touchAllAddresses(addresses);
    return result;
  }

  private async scanUtxoChain(
    chain: ChainRecord,
    options?: {
      autoSweep?: boolean;
      onDiscoveredBalance?: (candidate: SweepCandidate) => Promise<void>;
    },
  ): Promise<ScanChainResult> {
    const latestHeight = await this.withRpcFailover(chain, (rpcUrl) =>
      this.utxoAdapter.getLatestBlockHeight(rpcUrl),
    );
    return this.scanSingleBalanceChain(
      chain,
      latestHeight,
      options,
      (rpcUrl, address) => this.utxoAdapter.getAddressBalance(rpcUrl, address),
    );
  }

  private async scanSolanaChain(
    chain: ChainRecord,
    options?: {
      autoSweep?: boolean;
      onDiscoveredBalance?: (candidate: SweepCandidate) => Promise<void>;
    },
  ): Promise<ScanChainResult> {
    const latestSlot = await this.withRpcFailover(chain, (rpcUrl) =>
      this.solanaAdapter.getLatestSlot(rpcUrl),
    );

    const tokens = await this.tokenService.listEnabledByChain(chain.id);
    const addresses = await this.accountService.listScannableAddressesByChain(
      chain.id,
    );

    const result: ScanChainResult = {
      chainId: chain.id,
      addresses: addresses.length,
      balancesChecked: 0,
      balancesDiscovered: 0,
      sweepsTriggered: 0,
      candidates: [],
    };

    if (addresses.length === 0 || tokens.length === 0) {
      logger.info(
        {
          chainId: chain.id,
          chainType: chain.chainType,
          addressCount: addresses.length,
          tokenCount: tokens.length,
        },
        "scan skipped due to missing addresses or enabled tokens",
      );
      return result;
    }

    if (await this.shouldSkipByLatestBlock(chain.id, latestSlot)) {
      return result;
    }

    const tasks: Array<
      () => Promise<{
        checked: number;
        discovered: number;
        sweepsTriggered: number;
        candidates: SweepCandidate[];
      }>
    > = [];

    for (const token of tokens) {
      for (const addressRecord of addresses) {
        tasks.push(async () => {
          if (token.tokenType !== "native" && token.tokenType !== "spl") {
            return {
              checked: 0,
              discovered: 0,
              sweepsTriggered: 0,
              candidates: [],
            };
          }

          let balance = 0n;
          try {
            balance = await this.withRpcFailover(chain, (rpcUrl) => {
              if (token.tokenType === "native") {
                return this.solanaAdapter.getNativeBalance(
                  rpcUrl,
                  addressRecord.address,
                );
              }

              if (!token.contractAddress) {
                return Promise.resolve(0n);
              }

              return this.solanaAdapter.getSplTokenBalance(
                rpcUrl,
                addressRecord.address,
                token.contractAddress,
              );
            });
          } catch (error) {
            logger.warn(
              {
                chainId: chain.id,
                tokenId: token.id,
                address: addressRecord.address,
                error,
              },
              "balance query failed",
            );
            return {
              checked: 0,
              discovered: 0,
              sweepsTriggered: 0,
              candidates: [],
            };
          }

          const persistInput: {
            chain: ChainRecord;
            addressRecord: AccountAddressRecord;
            token: TokenRecord;
            balance: bigint;
            blockNumber: number;
            options?: {
              autoSweep?: boolean;
              onDiscoveredBalance?: (
                candidate: SweepCandidate,
              ) => Promise<void>;
            };
          } = {
            chain,
            addressRecord,
            token,
            balance,
            blockNumber: latestSlot,
          };
          if (options !== undefined) {
            persistInput.options = options;
          }

          const processed =
            await this.persistBalanceAndHandleSweep(persistInput);

          return {
            checked: 1,
            discovered: processed.discovered,
            sweepsTriggered: processed.sweepsTriggered,
            candidates: processed.candidates,
          };
        });
      }
    }

    const outcomes = await runWithConcurrency(
      tasks,
      this.env.SCAN_RPC_CONCURRENCY,
    );
    for (const outcome of outcomes) {
      result.balancesChecked += outcome.checked;
      result.balancesDiscovered += outcome.discovered;
      result.sweepsTriggered += outcome.sweepsTriggered;
      result.candidates.push(...outcome.candidates);
    }

    await this.touchAllAddresses(addresses);
    return result;
  }

  private async scanTonChain(
    chain: ChainRecord,
    options?: {
      autoSweep?: boolean;
      onDiscoveredBalance?: (candidate: SweepCandidate) => Promise<void>;
    },
  ): Promise<ScanChainResult> {
    const latestSeqno = await this.withRpcFailover(chain, (rpcUrl) =>
      this.tonAdapter.getMasterchainSeqno(rpcUrl),
    );
    return this.scanSingleBalanceChain(
      chain,
      latestSeqno,
      options,
      (rpcUrl, address) => this.tonAdapter.getNativeBalance(rpcUrl, address),
    );
  }

  private async scanSuiChain(
    chain: ChainRecord,
    options?: {
      autoSweep?: boolean;
      onDiscoveredBalance?: (candidate: SweepCandidate) => Promise<void>;
    },
  ): Promise<ScanChainResult> {
    const latestCheckpoint = await this.withRpcFailover(chain, (rpcUrl) =>
      this.suiAdapter.getLatestCheckpointSequenceNumber(rpcUrl),
    );

    return this.scanSingleBalanceChain(
      chain,
      latestCheckpoint,
      options,
      (rpcUrl, address) => this.suiAdapter.getNativeBalance(rpcUrl, address),
    );
  }

  private async scanTronChain(
    chain: ChainRecord,
    options?: {
      autoSweep?: boolean;
      onDiscoveredBalance?: (candidate: SweepCandidate) => Promise<void>;
    },
  ): Promise<ScanChainResult> {
    const latestBlock = await this.withRpcFailover(chain, (rpcUrl) =>
      this.tronAdapter.getLatestBlockNumber(rpcUrl),
    );

    const tokens = await this.tokenService.listEnabledByChain(chain.id);
    const addresses = await this.accountService.listScannableAddressesByChain(
      chain.id,
    );

    const result: ScanChainResult = {
      chainId: chain.id,
      addresses: addresses.length,
      balancesChecked: 0,
      balancesDiscovered: 0,
      sweepsTriggered: 0,
      candidates: [],
    };

    if (addresses.length === 0 || tokens.length === 0) {
      logger.info(
        {
          chainId: chain.id,
          chainType: chain.chainType,
          addressCount: addresses.length,
          tokenCount: tokens.length,
        },
        "scan skipped due to missing addresses or enabled tokens",
      );
      return result;
    }

    if (await this.shouldSkipByLatestBlock(chain.id, latestBlock)) {
      return result;
    }

    const tasks: Array<
      () => Promise<{
        checked: number;
        discovered: number;
        sweepsTriggered: number;
        candidates: SweepCandidate[];
      }>
    > = [];

    for (const token of tokens) {
      for (const addressRecord of addresses) {
        tasks.push(async () => {
          if (token.tokenType !== "native" && token.tokenType !== "trc20") {
            return {
              checked: 0,
              discovered: 0,
              sweepsTriggered: 0,
              candidates: [],
            };
          }

          let balance = 0n;
          try {
            balance = await this.withRpcFailover(chain, (rpcUrl) => {
              if (token.tokenType === "native") {
                return this.tronAdapter.getNativeBalance(
                  rpcUrl,
                  addressRecord.address,
                );
              }

              if (!token.contractAddress) {
                return Promise.resolve(0n);
              }

              return this.tronAdapter.getTrc20Balance(
                rpcUrl,
                token.contractAddress,
                addressRecord.address,
              );
            });
          } catch (error) {
            logger.warn(
              {
                chainId: chain.id,
                tokenId: token.id,
                address: addressRecord.address,
                error,
              },
              "balance query failed",
            );
            return {
              checked: 0,
              discovered: 0,
              sweepsTriggered: 0,
              candidates: [],
            };
          }

          const persistInput: {
            chain: ChainRecord;
            addressRecord: AccountAddressRecord;
            token: TokenRecord;
            balance: bigint;
            blockNumber: number;
            options?: {
              autoSweep?: boolean;
              onDiscoveredBalance?: (
                candidate: SweepCandidate,
              ) => Promise<void>;
            };
          } = {
            chain,
            addressRecord,
            token,
            balance,
            blockNumber: latestBlock,
          };
          if (options !== undefined) {
            persistInput.options = options;
          }

          const processed =
            await this.persistBalanceAndHandleSweep(persistInput);

          return {
            checked: 1,
            discovered: processed.discovered,
            sweepsTriggered: processed.sweepsTriggered,
            candidates: processed.candidates,
          };
        });
      }
    }

    const outcomes = await runWithConcurrency(
      tasks,
      this.env.SCAN_RPC_CONCURRENCY,
    );
    for (const outcome of outcomes) {
      result.balancesChecked += outcome.checked;
      result.balancesDiscovered += outcome.discovered;
      result.sweepsTriggered += outcome.sweepsTriggered;
      result.candidates.push(...outcome.candidates);
    }

    await this.touchAllAddresses(addresses);
    return result;
  }

  private async scanSingleBalanceChain(
    chain: ChainRecord,
    blockNumber: number,
    options:
      | {
          autoSweep?: boolean;
          onDiscoveredBalance?: (candidate: SweepCandidate) => Promise<void>;
        }
      | undefined,
    queryBalance: (rpcUrl: string, address: string) => Promise<bigint>,
  ): Promise<ScanChainResult> {
    const tokens = (
      await this.tokenService.listEnabledByChain(chain.id)
    ).filter((token) => token.tokenType === "native");
    const addresses = await this.accountService.listScannableAddressesByChain(
      chain.id,
    );

    const result: ScanChainResult = {
      chainId: chain.id,
      addresses: addresses.length,
      balancesChecked: 0,
      balancesDiscovered: 0,
      sweepsTriggered: 0,
      candidates: [],
    };

    if (addresses.length === 0 || tokens.length === 0) {
      logger.info(
        {
          chainId: chain.id,
          chainType: chain.chainType,
          addressCount: addresses.length,
          tokenCount: tokens.length,
        },
        "scan skipped due to missing addresses or enabled native tokens",
      );
      return result;
    }

    if (await this.shouldSkipByLatestBlock(chain.id, blockNumber)) {
      return result;
    }

    const tasks: Array<
      () => Promise<{
        checked: number;
        discovered: number;
        sweepsTriggered: number;
        candidates: SweepCandidate[];
      }>
    > = [];

    for (const token of tokens) {
      for (const addressRecord of addresses) {
        tasks.push(async () => {
          let balance = 0n;
          try {
            balance = await this.withRpcFailover(chain, (rpcUrl) =>
              queryBalance(rpcUrl, addressRecord.address),
            );
          } catch (error) {
            logger.warn(
              {
                chainId: chain.id,
                tokenId: token.id,
                address: addressRecord.address,
                error,
              },
              "balance query failed",
            );
            return {
              checked: 0,
              discovered: 0,
              sweepsTriggered: 0,
              candidates: [],
            };
          }

          const persistInput: {
            chain: ChainRecord;
            addressRecord: AccountAddressRecord;
            token: TokenRecord;
            balance: bigint;
            blockNumber: number;
            options?: {
              autoSweep?: boolean;
              onDiscoveredBalance?: (
                candidate: SweepCandidate,
              ) => Promise<void>;
            };
          } = {
            chain,
            addressRecord,
            token,
            balance,
            blockNumber,
          };
          if (options !== undefined) {
            persistInput.options = options;
          }

          const processed =
            await this.persistBalanceAndHandleSweep(persistInput);

          return {
            checked: 1,
            discovered: processed.discovered,
            sweepsTriggered: processed.sweepsTriggered,
            candidates: processed.candidates,
          };
        });
      }
    }

    const outcomes = await runWithConcurrency(
      tasks,
      this.env.SCAN_RPC_CONCURRENCY,
    );
    for (const outcome of outcomes) {
      result.balancesChecked += outcome.checked;
      result.balancesDiscovered += outcome.discovered;
      result.sweepsTriggered += outcome.sweepsTriggered;
      result.candidates.push(...outcome.candidates);
    }

    await this.touchAllAddresses(addresses);
    return result;
  }

  private async fetchEvmBalances(
    chain: ChainRecord,
    token: TokenRecord,
    addresses: string[],
  ): Promise<Map<string, bigint>> {
    return this.withRpcFailover(chain, async (rpcUrl) => {
      try {
        if (token.tokenType === "native") {
          return await this.evmAdapter.getNativeBalancesBatch(
            rpcUrl,
            addresses,
          );
        }

        if (!token.contractAddress) {
          return new Map(addresses.map((address) => [address, 0n]));
        }

        return await this.evmAdapter.getErc20BalancesBatch(
          rpcUrl,
          token.contractAddress,
          addresses,
        );
      } catch (error) {
        logger.warn(
          {
            chainId: chain.id,
            tokenId: token.id,
            error,
          },
          "multicall failed, fallback to single RPC calls",
        );

        const single = new Map<string, bigint>();
        for (const address of addresses) {
          const balance =
            token.tokenType === "native"
              ? await this.evmAdapter.getNativeBalance(rpcUrl, address)
              : token.contractAddress
                ? await this.evmAdapter.getErc20Balance(
                    rpcUrl,
                    token.contractAddress,
                    address,
                  )
                : 0n;
          single.set(address, balance);
        }

        return single;
      }
    });
  }

  private async persistBalanceAndHandleSweep(input: {
    chain: ChainRecord;
    addressRecord: AccountAddressRecord;
    token: TokenRecord;
    balance: bigint;
    blockNumber: number;
    options?: {
      autoSweep?: boolean;
      onDiscoveredBalance?: (candidate: SweepCandidate) => Promise<void>;
    };
  }): Promise<{
    discovered: number;
    sweepsTriggered: number;
    candidates: SweepCandidate[];
  }> {
    await db.insert(scanRecords).values({
      id: randomUUID(),
      accountAddressId: input.addressRecord.id,
      chainId: input.chain.id,
      tokenId: input.token.id,
      balance: input.balance.toString(),
      blockNumber: String(input.blockNumber),
    });

    const minAmount = BigInt(input.token.minSweepAmount);
    if (input.balance < minAmount) {
      logger.info(
        {
          chainId: input.chain.id,
          tokenId: input.token.id,
          accountAddressId: input.addressRecord.id,
          address: input.addressRecord.address,
          balance: input.balance.toString(),
          minSweepAmount: input.token.minSweepAmount,
        },
        "balance below sweep threshold",
      );
      return {
        discovered: 0,
        sweepsTriggered: 0,
        candidates: [],
      };
    }

    const candidate: SweepCandidate = {
      chainId: input.chain.id,
      accountAddressId: input.addressRecord.id,
      tokenId: input.token.id,
    };

    let sweepsTriggered = 0;
    if (input.options?.onDiscoveredBalance) {
      try {
        await input.options.onDiscoveredBalance(candidate);
        sweepsTriggered = 1;
        logger.info(
          {
            chainId: input.chain.id,
            tokenId: input.token.id,
            accountAddressId: input.addressRecord.id,
            address: input.addressRecord.address,
            balance: input.balance.toString(),
          },
          "sweep candidate enqueued",
        );
      } catch (error) {
        logger.error(
          {
            chainId: input.chain.id,
            tokenId: input.token.id,
            accountAddressId: input.addressRecord.id,
            error,
          },
          "enqueue sweep candidate failed",
        );
      }
    } else if (input.options?.autoSweep) {
      try {
        const sweep = await this.sweepEngine.trigger(
          input.addressRecord.id,
          input.token.id,
        );
        sweepsTriggered = 1;
        logger.info(
          {
            chainId: input.chain.id,
            tokenId: input.token.id,
            accountAddressId: input.addressRecord.id,
            address: input.addressRecord.address,
            balance: input.balance.toString(),
            sweepId: sweep.sweepId,
            sweepStatus: sweep.status,
            txHash: sweep.txHash,
          },
          "auto sweep executed",
        );
      } catch (error) {
        logger.error(
          {
            chainId: input.chain.id,
            tokenId: input.token.id,
            accountAddressId: input.addressRecord.id,
            error,
          },
          "auto sweep failed",
        );
      }
    } else {
      logger.info(
        {
          chainId: input.chain.id,
          tokenId: input.token.id,
          accountAddressId: input.addressRecord.id,
          address: input.addressRecord.address,
          balance: input.balance.toString(),
        },
        "sweep not triggered because autoSweep is disabled",
      );
    }

    return {
      discovered: 1,
      sweepsTriggered,
      candidates: [candidate],
    };
  }

  private async withRpcFailover<T>(
    chain: ChainRecord,
    operation: (rpcUrl: string) => Promise<T>,
  ): Promise<T> {
    const tried = new Set<string>();
    let lastError: unknown;

    while (tried.size < chain.rpcEndpoints.length) {
      let rpcUrl: string;
      try {
        rpcUrl = await this.chainService.pickHealthyRpc(chain.id);
      } catch (error) {
        lastError = error;
        logger.error(
          {
            chainId: chain.id,
            triedCount: tried.size,
            error,
          },
          "rpc selection failed",
        );
        break;
      }

      if (tried.has(rpcUrl)) {
        continue;
      }

      tried.add(rpcUrl);
      try {
        const result = await operation(rpcUrl);
        await this.chainService.reportRpcSuccess(chain.id, rpcUrl);
        return result;
      } catch (error) {
        await this.chainService.reportRpcFailure(chain.id, rpcUrl);
        lastError = error;
        logger.warn(
          {
            chainId: chain.id,
            rpcUrl,
            attemptedEndpoints: tried.size,
            totalEndpoints: chain.rpcEndpoints.length,
            error,
          },
          "rpc request failed, trying next endpoint",
        );
      }
    }

    throw (
      lastError ??
      new Error(`No healthy RPC endpoint available for chain ${chain.id}`)
    );
  }

  private async shouldSkipByLatestBlock(
    chainId: string,
    latestBlockNumber: number,
  ): Promise<boolean> {
    const rows = await db
      .select({ blockNumber: scanRecords.blockNumber })
      .from(scanRecords)
      .where(eq(scanRecords.chainId, chainId))
      .orderBy(desc(scanRecords.scannedAt))
      .limit(1);

    const latest = rows[0]?.blockNumber;
    if (!latest) {
      return false;
    }

    const parsed = Number(latest);
    if (!Number.isFinite(parsed)) {
      return false;
    }

    const shouldSkip = parsed >= latestBlockNumber;
    if (shouldSkip) {
      logger.info(
        {
          chainId,
          latestRecordedBlock: parsed,
          latestRemoteBlock: latestBlockNumber,
        },
        "scan skipped because latest block/checkpoint has not advanced",
      );
    }

    return shouldSkip;
  }

  private async touchAllAddresses(
    addresses: AccountAddressRecord[],
  ): Promise<void> {
    const scannedAt = new Date().toISOString();
    const tasks = addresses.map((address) =>
      this.accountService.touchLastScanned(address.id, scannedAt),
    );
    await Promise.all(tasks);
  }
}
