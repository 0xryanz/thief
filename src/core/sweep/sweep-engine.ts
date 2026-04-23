import { randomUUID } from "node:crypto";

import { desc, eq, sql } from "drizzle-orm";
import { Contract, HDNodeWallet, Wallet } from "ethers";
import { ECPairFactory } from "ecpair";
import { networks, payments, Psbt, initEccLib } from "bitcoinjs-lib";
import * as ecc from "tiny-secp256k1";

import { EvmAdapter } from "../../adapters/evm/evm-adapter.js";
import { SolanaAdapter } from "../../adapters/solana/solana-adapter.js";
import { TronAdapter } from "../../adapters/tron/tron-adapter.js";
import { SuiAdapter } from "../../adapters/sui/sui-adapter.js";
import { TonAdapter } from "../../adapters/ton/ton-adapter.js";
import { UtxoAdapter } from "../../adapters/utxo/utxo-adapter.js";
import { db } from "../../db/client.js";
import { accountAddresses, sweepTransactions } from "../../db/schema.js";
import { SecretDecryptError, withDecryptedSecret } from "../../lib/crypto.js";
import { logger } from "../../lib/logger.js";
import type { SweepStatus } from "../../types/domain.js";
import { AccountService } from "../account/account-service.js";
import { AlertService } from "../alert/alert-service.js";
import { ChainService } from "../chain/chain-service.js";
import { RiskController } from "../risk/risk-controller.js";
import { TokenService } from "../token/token-service.js";

const ERC20_ABI = [
  "function balanceOf(address owner) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
];

initEccLib(ecc);
const ECPair = ECPairFactory(ecc);

interface InsertSweepInput {
  accountAddressId: string;
  chainId: string;
  tokenId: string;
  fromAddress: string;
  toAddress: string;
  amount: string;
  status: SweepStatus;
  failureReason?: string;
  txHash?: string;
  gasUsed?: string;
  gasCost?: string;
}

export interface SweepResult {
  sweepId: string;
  status: SweepStatus;
  txHash?: string;
  amount: string;
}

export interface SweepHistoryRecord {
  id: string;
  chainId: string;
  tokenId: string;
  fromAddress: string;
  amount: string;
  status: SweepStatus;
  txHash: string | null;
  createdAt: string;
}

export interface SweepStats {
  total: {
    count: number;
    successCount: number;
    successRate: number;
    totalAmount: string;
  };
  byChain: Array<{
    chainId: string;
    count: number;
    confirmedCount: number;
    totalAmount: string;
  }>;
  last24h: {
    count: number;
    confirmedCount: number;
    totalAmount: string;
  };
}

export class SweepEngine {
  constructor(
    private readonly accountService = new AccountService(),
    private readonly chainService = new ChainService(),
    private readonly tokenService = new TokenService(),
    private readonly evmAdapter = new EvmAdapter(),
    private readonly riskController = new RiskController(),
    private readonly utxoAdapter = new UtxoAdapter(),
    private readonly solanaAdapter = new SolanaAdapter(),
    private readonly suiAdapter = new SuiAdapter(),
    private readonly tonAdapter = new TonAdapter(),
    private readonly alertService = new AlertService(),
    private readonly tronAdapter = new TronAdapter(),
  ) {}

  async trigger(
    accountAddressId: string,
    tokenId: string,
  ): Promise<SweepResult> {
    const startedAt = process.hrtime.bigint();
    const accountAddress =
      await this.accountService.getAddressById(accountAddressId);
    const token = await this.tokenService.getTokenById(tokenId);

    logger.info(
      {
        accountAddressId,
        tokenId,
        addressChainId: accountAddress.chainId,
        tokenChainId: token.chainId,
        tokenType: token.tokenType,
      },
      "sweep trigger requested",
    );

    if (accountAddress.chainId !== token.chainId) {
      logger.error(
        {
          accountAddressId,
          tokenId,
          addressChainId: accountAddress.chainId,
          tokenChainId: token.chainId,
        },
        "sweep trigger rejected because address and token chain mismatch",
      );
      throw new Error(
        `Token ${tokenId} does not belong to address chain ${accountAddress.chainId}`,
      );
    }

    const chain = await this.chainService.getChainById(accountAddress.chainId);
    logger.info(
      {
        accountAddressId,
        tokenId,
        chainId: chain.id,
        chainType: chain.chainType,
        tokenType: token.tokenType,
      },
      "dispatching sweep by chain type",
    );

    if (chain.chainType === "utxo") {
      const result = await this.triggerUtxoSweep(
        chain.id,
        accountAddress.id,
        token.id,
      );
      logger.info(
        {
          accountAddressId,
          tokenId,
          chainId: chain.id,
          chainType: chain.chainType,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          sweepId: result.sweepId,
          status: result.status,
          txHash: result.txHash,
        },
        "sweep trigger completed",
      );
      return result;
    }

    if (chain.chainType === "solana") {
      const result = await this.triggerSolanaSweep(
        chain.id,
        accountAddress.id,
        token.id,
      );
      logger.info(
        {
          accountAddressId,
          tokenId,
          chainId: chain.id,
          chainType: chain.chainType,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          sweepId: result.sweepId,
          status: result.status,
          txHash: result.txHash,
        },
        "sweep trigger completed",
      );
      return result;
    }

    if (chain.chainType === "ton") {
      const result = await this.triggerTonSweep(
        chain.id,
        accountAddress.id,
        token.id,
      );
      logger.info(
        {
          accountAddressId,
          tokenId,
          chainId: chain.id,
          chainType: chain.chainType,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          sweepId: result.sweepId,
          status: result.status,
          txHash: result.txHash,
        },
        "sweep trigger completed",
      );
      return result;
    }

    if (chain.chainType === "sui") {
      const result = await this.triggerSuiSweep(
        chain.id,
        accountAddress.id,
        token.id,
      );
      logger.info(
        {
          accountAddressId,
          tokenId,
          chainId: chain.id,
          chainType: chain.chainType,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          sweepId: result.sweepId,
          status: result.status,
          txHash: result.txHash,
        },
        "sweep trigger completed",
      );
      return result;
    }

    if (chain.chainType === "tron") {
      const result = await this.triggerTronSweep(
        chain.id,
        accountAddress.id,
        token.id,
      );
      logger.info(
        {
          accountAddressId,
          tokenId,
          chainId: chain.id,
          chainType: chain.chainType,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          sweepId: result.sweepId,
          status: result.status,
          txHash: result.txHash,
        },
        "sweep trigger completed",
      );
      return result;
    }

    if (chain.chainType !== "evm") {
      logger.warn(
        {
          accountAddressId,
          tokenId,
          chainId: chain.id,
          chainType: chain.chainType,
        },
        "sweep skipped because chain type is unsupported",
      );
      const sweepId = await this.insertSweep({
        accountAddressId: accountAddress.id,
        chainId: chain.id,
        tokenId: token.id,
        fromAddress: accountAddress.address,
        toAddress: chain.collectorAddress,
        amount: "0",
        status: "skipped",
        failureReason: `unsupported_chain_type_${chain.chainType}`,
      });

      return {
        sweepId,
        status: "skipped",
        amount: "0",
      };
    }

    const rpcUrl = await this.chainService.pickHealthyRpc(chain.id);
    const accountSecret = await this.accountService.getAccountSecretRecord(
      accountAddress.accountId,
    );

    try {
      const result: SweepResult = await withDecryptedSecret(
        {
          encryptedKey: accountSecret.encryptedKey,
          keyIv: accountSecret.keyIv,
          keyTag: accountSecret.keyTag,
        },
        async (secretBuffer) => {
          const privateKey = this.resolvePrivateKey(
            accountSecret.keyType,
            secretBuffer,
            accountAddress.derivationPath,
          );

          const provider = this.evmAdapter.getProvider(rpcUrl);
          const signer = new Wallet(privateKey, provider);

          if (token.tokenType === "native") {
            return this.sweepNative({
              accountId: accountAddress.accountId,
              accountAddressId: accountAddress.id,
              fromAddress: accountAddress.address,
              tokenId: token.id,
              chainId: chain.id,
              collectorAddress: chain.collectorAddress,
              minSweepAmount: BigInt(token.minSweepAmount),
              confirmations: chain.confirmations,
              signer,
            });
          }

          if (!token.contractAddress) {
            throw new Error(`Token ${token.id} missing contract address`);
          }

          return this.sweepErc20({
            accountId: accountAddress.accountId,
            accountAddressId: accountAddress.id,
            fromAddress: accountAddress.address,
            tokenId: token.id,
            chainId: chain.id,
            collectorAddress: chain.collectorAddress,
            minSweepAmount: BigInt(token.minSweepAmount),
            contractAddress: token.contractAddress,
            confirmations: chain.confirmations,
            signer,
          });
        },
      );

      logger.info(
        {
          accountAddressId,
          tokenId,
          chainId: chain.id,
          chainType: chain.chainType,
          tokenType: token.tokenType,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          sweepId: result.sweepId,
          status: result.status,
          txHash: result.txHash,
        },
        "sweep trigger completed",
      );

      return result;
    } catch (error) {
      if (error instanceof SecretDecryptError) {
        await this.riskController.recordDecryptFailure(
          accountAddress.accountId,
          error.message,
        );
      }

      logger.error(
        {
          accountAddressId,
          tokenId,
          chainId: chain.id,
          chainType: chain.chainType,
          tokenType: token.tokenType,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          error,
        },
        "sweep trigger failed",
      );

      throw error;
    }
  }

  private async triggerUtxoSweep(
    chainId: string,
    accountAddressId: string,
    tokenId: string,
  ): Promise<SweepResult> {
    const startedAt = process.hrtime.bigint();
    const [chain, accountAddress, token] = await Promise.all([
      this.chainService.getChainById(chainId),
      this.accountService.getAddressById(accountAddressId),
      this.tokenService.getTokenById(tokenId),
    ]);

    logger.info(
      {
        chainId,
        chainType: chain.chainType,
        accountAddressId,
        tokenId,
        tokenType: token.tokenType,
      },
      "utxo sweep started",
    );

    if (token.tokenType !== "native") {
      logger.info(
        {
          chainId,
          accountAddressId,
          tokenId,
          tokenType: token.tokenType,
        },
        "utxo sweep skipped because token type is not native",
      );
      const sweepId = await this.insertSweep({
        accountAddressId,
        chainId,
        tokenId,
        fromAddress: accountAddress.address,
        toAddress: chain.collectorAddress,
        amount: "0",
        status: "skipped",
        failureReason: "utxo_only_supports_native_token",
      });

      return {
        sweepId,
        status: "skipped",
        amount: "0",
      };
    }

    const accountSecret = await this.accountService.getAccountSecretRecord(
      accountAddress.accountId,
    );
    const rpcUrl = await this.chainService.pickHealthyRpc(chain.id);
    const network = this.resolveBitcoinNetwork(chain.id);

    try {
      return await withDecryptedSecret(
        {
          encryptedKey: accountSecret.encryptedKey,
          keyIv: accountSecret.keyIv,
          keyTag: accountSecret.keyTag,
        },
        async (secretBuffer) => {
          const secret = secretBuffer.toString("utf8").trim();

          const pair =
            accountSecret.keyType === "wif"
              ? ECPair.fromWIF(secret, network)
              : accountSecret.keyType === "mnemonic"
                ? (() => {
                    const wallet = HDNodeWallet.fromPhrase(
                      secret,
                      undefined,
                      accountAddress.derivationPath ?? "m/84'/0'/0'/0/0",
                    );
                    return ECPair.fromPrivateKey(
                      Buffer.from(wallet.privateKey.slice(2), "hex"),
                      { network },
                    );
                  })()
                : (() => {
                    const normalized = secret.startsWith("0x")
                      ? secret.slice(2)
                      : secret;
                    return ECPair.fromPrivateKey(
                      Buffer.from(normalized, "hex"),
                      { network },
                    );
                  })();

          const payment = payments.p2wpkh({
            pubkey: Buffer.from(pair.publicKey),
            network,
          });
          if (!payment.output) {
            throw new Error("Failed to create UTXO output script");
          }

          const utxos = await this.utxoAdapter.listUtxos(
            rpcUrl,
            accountAddress.address,
          );
          if (utxos.length === 0) {
            logger.info(
              {
                chainId,
                accountAddressId,
                tokenId,
                address: accountAddress.address,
              },
              "utxo sweep skipped because address has no utxos",
            );
            const sweepId = await this.insertSweep({
              accountAddressId,
              chainId,
              tokenId,
              fromAddress: accountAddress.address,
              toAddress: chain.collectorAddress,
              amount: "0",
              status: "skipped",
              failureReason: "no_utxo",
            });
            return {
              sweepId,
              status: "skipped",
              amount: "0",
            };
          }

          const totalInput = utxos.reduce(
            (sum, item) => sum + BigInt(item.value),
            0n,
          );
          const feeRate = await this.utxoAdapter.getFeeRate(rpcUrl);
          const estimatedVbytes = BigInt(utxos.length * 68 + 31 + 10);
          const fee = BigInt(Math.ceil(Number(estimatedVbytes) * feeRate));
          const netAmount = totalInput - fee;
          const minSweepAmount = BigInt(token.minSweepAmount);

          if (netAmount <= 0n || netAmount < minSweepAmount) {
            logger.info(
              {
                chainId,
                accountAddressId,
                tokenId,
                totalInput: totalInput.toString(),
                fee: fee.toString(),
                netAmount: netAmount.toString(),
                minSweepAmount: token.minSweepAmount,
              },
              "utxo sweep stopped because net amount is below threshold",
            );
            const sweepId = await this.insertSweep({
              accountAddressId,
              chainId,
              tokenId,
              fromAddress: accountAddress.address,
              toAddress: chain.collectorAddress,
              amount: netAmount > 0n ? netAmount.toString() : "0",
              status: "gas_insufficient",
              failureReason: "insufficient_utxo_balance_after_fee",
            });
            return {
              sweepId,
              status: "gas_insufficient",
              amount: netAmount > 0n ? netAmount.toString() : "0",
            };
          }

          const sweepId = await this.insertSweep({
            accountAddressId,
            chainId,
            tokenId,
            fromAddress: accountAddress.address,
            toAddress: chain.collectorAddress,
            amount: netAmount.toString(),
            status: "pending",
          });

          const psbt = new Psbt({ network });
          for (const utxo of utxos) {
            psbt.addInput({
              hash: utxo.txid,
              index: utxo.vout,
              witnessUtxo: {
                script: payment.output,
                value: BigInt(utxo.value),
              },
            });
          }

          psbt.addOutput({
            address: chain.collectorAddress,
            value: netAmount,
          });

          psbt.signAllInputs(pair);
          psbt.finalizeAllInputs();
          const txHex = psbt.extractTransaction().toHex();

          const txHash = await this.utxoAdapter.broadcastTx(rpcUrl, txHex);
          logger.info(
            {
              chainId,
              accountAddressId,
              tokenId,
              sweepId,
              txHash,
              amount: netAmount.toString(),
            },
            "utxo sweep broadcasted",
          );
          await this.updateSweep(sweepId, {
            status: "broadcasted",
            txHash,
          });

          let confirmed = false;
          for (let i = 0; i < 10; i += 1) {
            confirmed = await this.utxoAdapter.isTxConfirmed(rpcUrl, txHash);
            if (confirmed) {
              break;
            }

            await new Promise((resolve) => setTimeout(resolve, 3000));
          }

          if (!confirmed) {
            await this.updateSweep(sweepId, {
              status: "failed",
              txHash,
              failureReason: "utxo_confirmation_timeout",
            });
            await this.riskController.recordSweepFailure(
              accountAddress.accountId,
              "utxo_confirmation_timeout",
              {
                chainId,
                tokenId,
                txHash,
              },
            );
            logger.error(
              {
                chainId,
                accountAddressId,
                tokenId,
                sweepId,
                txHash,
                amount: netAmount.toString(),
              },
              "utxo sweep failed because confirmation timed out",
            );
            return {
              sweepId,
              status: "failed",
              txHash,
              amount: netAmount.toString(),
            };
          }

          await this.updateSweep(sweepId, {
            status: "confirmed",
            txHash,
          });
          await this.riskController.recordSweepSuccess(
            accountAddress.accountId,
            {
              chainId,
              tokenId,
              txHash,
            },
          );
          await this.incrementAddressSwept(
            accountAddress.id,
            netAmount.toString(),
          );
          await this.notifySweepCompleted(
            chainId,
            tokenId,
            accountAddress.address,
            netAmount.toString(),
            txHash,
          );

          logger.info(
            {
              chainId,
              accountAddressId,
              tokenId,
              sweepId,
              txHash,
              amount: netAmount.toString(),
              durationMs:
                Number(process.hrtime.bigint() - startedAt) / 1_000_000,
            },
            "utxo sweep confirmed",
          );

          return {
            sweepId,
            status: "confirmed",
            txHash,
            amount: netAmount.toString(),
          };
        },
      );
    } catch (error) {
      if (error instanceof SecretDecryptError) {
        await this.riskController.recordDecryptFailure(
          accountAddress.accountId,
          error.message,
        );
      }
      logger.error(
        {
          chainId,
          accountAddressId,
          tokenId,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          error,
        },
        "utxo sweep failed",
      );
      throw error;
    }
  }

  private async triggerSolanaSweep(
    chainId: string,
    accountAddressId: string,
    tokenId: string,
  ): Promise<SweepResult> {
    const startedAt = process.hrtime.bigint();
    const [chain, accountAddress, token] = await Promise.all([
      this.chainService.getChainById(chainId),
      this.accountService.getAddressById(accountAddressId),
      this.tokenService.getTokenById(tokenId),
    ]);

    logger.info(
      {
        chainId,
        chainType: chain.chainType,
        accountAddressId,
        tokenId,
        tokenType: token.tokenType,
      },
      "solana sweep started",
    );

    const accountSecret = await this.accountService.getAccountSecretRecord(
      accountAddress.accountId,
    );
    if (accountSecret.keyType !== "private_key") {
      logger.error(
        {
          chainId,
          accountAddressId,
          tokenId,
          keyType: accountSecret.keyType,
        },
        "solana sweep rejected because key type is unsupported",
      );
      throw new Error("Solana sweep currently supports private_key only");
    }

    const rpcUrl = await this.chainService.pickHealthyRpc(chain.id);
    try {
      const result: SweepResult = await withDecryptedSecret(
        {
          encryptedKey: accountSecret.encryptedKey,
          keyIv: accountSecret.keyIv,
          keyTag: accountSecret.keyTag,
        },
        async (secretBuffer) => {
          const secret = secretBuffer.toString("utf8").trim();
          const minSweepAmount = BigInt(token.minSweepAmount);

          if (token.tokenType === "native") {
            const result = await this.solanaAdapter.sweepNative({
              rpcUrl,
              secret,
              fromAddress: accountAddress.address,
              collectorAddress: chain.collectorAddress,
              minSweepAmount,
            });
            return this.persistSolanaSweepResult({
              accountId: accountAddress.accountId,
              accountAddressId,
              chainId,
              tokenId,
              fromAddress: accountAddress.address,
              toAddress: chain.collectorAddress,
              result,
            });
          }

          if (token.tokenType === "spl") {
            if (!token.contractAddress) {
              throw new Error(`Token ${token.id} missing SPL mint address`);
            }

            const result = await this.solanaAdapter.sweepSplToken({
              rpcUrl,
              secret,
              fromAddress: accountAddress.address,
              collectorAddress: chain.collectorAddress,
              mintAddress: token.contractAddress,
              decimals: token.decimals,
              minSweepAmount,
            });
            return this.persistSolanaSweepResult({
              accountId: accountAddress.accountId,
              accountAddressId,
              chainId,
              tokenId,
              fromAddress: accountAddress.address,
              toAddress: chain.collectorAddress,
              result,
            });
          }

          const sweepId = await this.insertSweep({
            accountAddressId,
            chainId,
            tokenId,
            fromAddress: accountAddress.address,
            toAddress: chain.collectorAddress,
            amount: "0",
            status: "skipped",
            failureReason: `unsupported_token_type_${token.tokenType}`,
          });

          return {
            sweepId,
            status: "skipped",
            amount: "0",
          };
        },
      );

      logger.info(
        {
          chainId,
          accountAddressId,
          tokenId,
          tokenType: token.tokenType,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          sweepId: result.sweepId,
          status: result.status,
          txHash: result.txHash,
        },
        "solana sweep completed",
      );

      return result;
    } catch (error) {
      if (error instanceof SecretDecryptError) {
        await this.riskController.recordDecryptFailure(
          accountAddress.accountId,
          error.message,
        );
      }
      logger.error(
        {
          chainId,
          accountAddressId,
          tokenId,
          tokenType: token.tokenType,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          error,
        },
        "solana sweep failed",
      );
      throw error;
    }
  }

  private async triggerTonSweep(
    chainId: string,
    accountAddressId: string,
    tokenId: string,
  ): Promise<SweepResult> {
    const startedAt = process.hrtime.bigint();
    const [chain, accountAddress, token] = await Promise.all([
      this.chainService.getChainById(chainId),
      this.accountService.getAddressById(accountAddressId),
      this.tokenService.getTokenById(tokenId),
    ]);

    logger.info(
      {
        chainId,
        chainType: chain.chainType,
        accountAddressId,
        tokenId,
        tokenType: token.tokenType,
      },
      "ton sweep started",
    );

    if (token.tokenType !== "native") {
      logger.info(
        {
          chainId,
          accountAddressId,
          tokenId,
          tokenType: token.tokenType,
        },
        "ton sweep skipped because token type is not native",
      );
      const sweepId = await this.insertSweep({
        accountAddressId,
        chainId,
        tokenId,
        fromAddress: accountAddress.address,
        toAddress: chain.collectorAddress,
        amount: "0",
        status: "skipped",
        failureReason: "ton_only_supports_native_token",
      });

      return {
        sweepId,
        status: "skipped",
        amount: "0",
      };
    }

    const accountSecret = await this.accountService.getAccountSecretRecord(
      accountAddress.accountId,
    );
    if (
      accountSecret.keyType !== "private_key" &&
      accountSecret.keyType !== "mnemonic"
    ) {
      logger.error(
        {
          chainId,
          accountAddressId,
          tokenId,
          keyType: accountSecret.keyType,
        },
        "ton sweep rejected because key type is unsupported",
      );
      throw new Error("TON sweep supports private_key or mnemonic");
    }
    const tonKeyType: "private_key" | "mnemonic" = accountSecret.keyType;

    const rpcUrl = await this.chainService.pickHealthyRpc(chain.id);
    try {
      const result: SweepResult = await withDecryptedSecret(
        {
          encryptedKey: accountSecret.encryptedKey,
          keyIv: accountSecret.keyIv,
          keyTag: accountSecret.keyTag,
        },
        async (secretBuffer) => {
          const secret = secretBuffer.toString("utf8").trim();
          const result = await this.tonAdapter.sweepNative({
            rpcUrl,
            keyType: tonKeyType,
            secret,
            fromAddress: accountAddress.address,
            collectorAddress: chain.collectorAddress,
            minSweepAmount: BigInt(token.minSweepAmount),
          });

          return this.persistTonSweepResult({
            accountId: accountAddress.accountId,
            accountAddressId,
            chainId,
            tokenId,
            fromAddress: accountAddress.address,
            toAddress: chain.collectorAddress,
            result,
          });
        },
      );

      logger.info(
        {
          chainId,
          accountAddressId,
          tokenId,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          sweepId: result.sweepId,
          status: result.status,
          txHash: result.txHash,
        },
        "ton sweep completed",
      );

      return result;
    } catch (error) {
      if (error instanceof SecretDecryptError) {
        await this.riskController.recordDecryptFailure(
          accountAddress.accountId,
          error.message,
        );
      }
      logger.error(
        {
          chainId,
          accountAddressId,
          tokenId,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          error,
        },
        "ton sweep failed",
      );
      throw error;
    }
  }

  private async triggerTronSweep(
    chainId: string,
    accountAddressId: string,
    tokenId: string,
  ): Promise<SweepResult> {
    const startedAt = process.hrtime.bigint();
    const [chain, accountAddress, token] = await Promise.all([
      this.chainService.getChainById(chainId),
      this.accountService.getAddressById(accountAddressId),
      this.tokenService.getTokenById(tokenId),
    ]);

    logger.info(
      {
        chainId,
        chainType: chain.chainType,
        accountAddressId,
        tokenId,
        tokenType: token.tokenType,
      },
      "tron sweep started",
    );

    const accountSecret = await this.accountService.getAccountSecretRecord(
      accountAddress.accountId,
    );
    if (
      accountSecret.keyType !== "private_key" &&
      accountSecret.keyType !== "mnemonic"
    ) {
      logger.error(
        {
          chainId,
          accountAddressId,
          tokenId,
          keyType: accountSecret.keyType,
        },
        "tron sweep rejected because key type is unsupported",
      );
      throw new Error("TRON sweep supports private_key or mnemonic");
    }
    const tronKeyType: "private_key" | "mnemonic" = accountSecret.keyType;

    const rpcUrl = await this.chainService.pickHealthyRpc(chain.id);
    try {
      const result: SweepResult = await withDecryptedSecret(
        {
          encryptedKey: accountSecret.encryptedKey,
          keyIv: accountSecret.keyIv,
          keyTag: accountSecret.keyTag,
        },
        async (secretBuffer) => {
          const secret = this.resolvePrivateKey(
            tronKeyType,
            secretBuffer,
            accountAddress.derivationPath,
            "m/44'/195'/0'/0/0",
          );
          const minSweepAmount = BigInt(token.minSweepAmount);
          let result:
            | {
                txHash: string;
                amount: string;
                fee: string;
              }
            | {
                skipped: true;
                amount: string;
                reason: string;
              };

          if (token.tokenType === "native") {
            result = await this.tronAdapter.sweepNative({
              rpcUrl,
              secret,
              fromAddress: accountAddress.address,
              collectorAddress: chain.collectorAddress,
              minSweepAmount,
            });
          } else if (token.tokenType === "trc20") {
            if (!token.contractAddress) {
              throw new Error(`Token ${token.id} missing TRC20 contract address`);
            }

            result = await this.tronAdapter.sweepTrc20({
              rpcUrl,
              secret,
              fromAddress: accountAddress.address,
              collectorAddress: chain.collectorAddress,
              contractAddress: token.contractAddress,
              minSweepAmount,
            });
          } else {
            const sweepId = await this.insertSweep({
              accountAddressId,
              chainId,
              tokenId,
              fromAddress: accountAddress.address,
              toAddress: chain.collectorAddress,
              amount: "0",
              status: "skipped",
              failureReason: `unsupported_token_type_${token.tokenType}`,
            });

            return {
              sweepId,
              status: "skipped",
              amount: "0",
            };
          }

          return this.persistTronSweepResult({
            accountId: accountAddress.accountId,
            accountAddressId,
            chainId,
            tokenId,
            fromAddress: accountAddress.address,
            toAddress: chain.collectorAddress,
            result,
          });
        },
      );

      logger.info(
        {
          chainId,
          accountAddressId,
          tokenId,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          sweepId: result.sweepId,
          status: result.status,
          txHash: result.txHash,
        },
        "tron sweep completed",
      );

      return result;
    } catch (error) {
      if (error instanceof SecretDecryptError) {
        await this.riskController.recordDecryptFailure(
          accountAddress.accountId,
          error.message,
        );
      }
      logger.error(
        {
          chainId,
          accountAddressId,
          tokenId,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          error,
        },
        "tron sweep failed",
      );
      throw error;
    }
  }

  private async triggerSuiSweep(
    chainId: string,
    accountAddressId: string,
    tokenId: string,
  ): Promise<SweepResult> {
    const startedAt = process.hrtime.bigint();
    const [chain, accountAddress, token] = await Promise.all([
      this.chainService.getChainById(chainId),
      this.accountService.getAddressById(accountAddressId),
      this.tokenService.getTokenById(tokenId),
    ]);

    logger.info(
      {
        chainId,
        chainType: chain.chainType,
        accountAddressId,
        tokenId,
        tokenType: token.tokenType,
      },
      "sui sweep started",
    );

    if (token.tokenType !== "native") {
      logger.info(
        {
          chainId,
          accountAddressId,
          tokenId,
          tokenType: token.tokenType,
        },
        "sui sweep skipped because token type is not native",
      );
      const sweepId = await this.insertSweep({
        accountAddressId,
        chainId,
        tokenId,
        fromAddress: accountAddress.address,
        toAddress: chain.collectorAddress,
        amount: "0",
        status: "skipped",
        failureReason: "sui_only_supports_native_token",
      });

      return {
        sweepId,
        status: "skipped",
        amount: "0",
      };
    }

    const accountSecret = await this.accountService.getAccountSecretRecord(
      accountAddress.accountId,
    );
    if (accountSecret.keyType !== "private_key") {
      logger.error(
        {
          chainId,
          accountAddressId,
          tokenId,
          keyType: accountSecret.keyType,
        },
        "sui sweep rejected because key type is unsupported",
      );
      throw new Error("Sui sweep currently supports private_key only");
    }

    const rpcUrl = await this.chainService.pickHealthyRpc(chain.id);
    try {
      const result: SweepResult = await withDecryptedSecret(
        {
          encryptedKey: accountSecret.encryptedKey,
          keyIv: accountSecret.keyIv,
          keyTag: accountSecret.keyTag,
        },
        async (secretBuffer) => {
          const secret = secretBuffer.toString("utf8").trim();
          const result = await this.suiAdapter.sweepNative({
            rpcUrl,
            secret,
            fromAddress: accountAddress.address,
            collectorAddress: chain.collectorAddress,
            minSweepAmount: BigInt(token.minSweepAmount),
          });

          return this.persistSuiSweepResult({
            accountId: accountAddress.accountId,
            accountAddressId,
            chainId,
            tokenId,
            fromAddress: accountAddress.address,
            toAddress: chain.collectorAddress,
            result,
          });
        },
      );

      logger.info(
        {
          chainId,
          accountAddressId,
          tokenId,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          sweepId: result.sweepId,
          status: result.status,
          txHash: result.txHash,
        },
        "sui sweep completed",
      );

      return result;
    } catch (error) {
      if (error instanceof SecretDecryptError) {
        await this.riskController.recordDecryptFailure(
          accountAddress.accountId,
          error.message,
        );
      }

      logger.error(
        {
          chainId,
          accountAddressId,
          tokenId,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          error,
        },
        "sui sweep failed",
      );

      throw error;
    }
  }

  private async persistSuiSweepResult(input: {
    accountId: string;
    accountAddressId: string;
    chainId: string;
    tokenId: string;
    fromAddress: string;
    toAddress: string;
    result:
      | {
          txHash: string;
          amount: string;
          fee: string;
        }
      | {
          skipped: true;
          amount: string;
          reason: string;
        };
  }): Promise<SweepResult> {
    if ("skipped" in input.result) {
      const status =
        input.result.reason === "insufficient_balance_for_fee"
          ? "gas_insufficient"
          : "skipped";
      logger.info(
        {
          chainId: input.chainId,
          tokenId: input.tokenId,
          accountAddressId: input.accountAddressId,
          fromAddress: input.fromAddress,
          status,
          reason: input.result.reason,
          amount: input.result.amount,
        },
        "sui sweep finished with non-confirmed status",
      );
      const sweepId = await this.insertSweep({
        accountAddressId: input.accountAddressId,
        chainId: input.chainId,
        tokenId: input.tokenId,
        fromAddress: input.fromAddress,
        toAddress: input.toAddress,
        amount: input.result.amount,
        status,
        failureReason: input.result.reason,
      });

      if (status === "gas_insufficient") {
        await this.notifySweepFailed({
          chainId: input.chainId,
          tokenId: input.tokenId,
          fromAddress: input.fromAddress,
          reason: input.result.reason,
        });
      }

      return {
        sweepId,
        status,
        amount: input.result.amount,
      };
    }

    const sweepId = await this.insertSweep({
      accountAddressId: input.accountAddressId,
      chainId: input.chainId,
      tokenId: input.tokenId,
      fromAddress: input.fromAddress,
      toAddress: input.toAddress,
      amount: input.result.amount,
      status: "pending",
    });

    await this.updateSweep(sweepId, {
      status: "broadcasted",
      txHash: input.result.txHash,
    });

    await this.updateSweep(sweepId, {
      status: "confirmed",
      txHash: input.result.txHash,
      gasCost: input.result.fee,
    });
    await this.riskController.recordSweepSuccess(input.accountId, {
      chainId: input.chainId,
      tokenId: input.tokenId,
      txHash: input.result.txHash,
    });
    await this.incrementAddressSwept(
      input.accountAddressId,
      input.result.amount,
    );
    await this.notifySweepCompleted(
      input.chainId,
      input.tokenId,
      input.fromAddress,
      input.result.amount,
      input.result.txHash,
    );

    logger.info(
      {
        chainId: input.chainId,
        tokenId: input.tokenId,
        accountAddressId: input.accountAddressId,
        fromAddress: input.fromAddress,
        sweepId,
        txHash: input.result.txHash,
        amount: input.result.amount,
      },
      "sui sweep confirmed",
    );

    return {
      sweepId,
      status: "confirmed",
      txHash: input.result.txHash,
      amount: input.result.amount,
    };
  }

  private async persistSolanaSweepResult(input: {
    accountId: string;
    accountAddressId: string;
    chainId: string;
    tokenId: string;
    fromAddress: string;
    toAddress: string;
    result:
      | {
          txHash: string;
          amount: string;
          fee: string;
        }
      | {
          skipped: true;
          amount: string;
          reason: string;
        };
  }): Promise<SweepResult> {
    if ("skipped" in input.result) {
      const status =
        input.result.reason === "insufficient_balance_for_fee"
          ? "gas_insufficient"
          : "skipped";
      logger.info(
        {
          chainId: input.chainId,
          tokenId: input.tokenId,
          accountAddressId: input.accountAddressId,
          fromAddress: input.fromAddress,
          status,
          reason: input.result.reason,
          amount: input.result.amount,
        },
        "solana sweep finished with non-confirmed status",
      );
      const sweepId = await this.insertSweep({
        accountAddressId: input.accountAddressId,
        chainId: input.chainId,
        tokenId: input.tokenId,
        fromAddress: input.fromAddress,
        toAddress: input.toAddress,
        amount: input.result.amount,
        status,
        failureReason: input.result.reason,
      });

      if (status === "gas_insufficient") {
        await this.notifySweepFailed({
          chainId: input.chainId,
          tokenId: input.tokenId,
          fromAddress: input.fromAddress,
          reason: input.result.reason,
        });
      }

      return {
        sweepId,
        status,
        amount: input.result.amount,
      };
    }

    const sweepId = await this.insertSweep({
      accountAddressId: input.accountAddressId,
      chainId: input.chainId,
      tokenId: input.tokenId,
      fromAddress: input.fromAddress,
      toAddress: input.toAddress,
      amount: input.result.amount,
      status: "pending",
    });

    await this.updateSweep(sweepId, {
      status: "broadcasted",
      txHash: input.result.txHash,
    });

    await this.updateSweep(sweepId, {
      status: "confirmed",
      txHash: input.result.txHash,
      gasCost: input.result.fee,
    });
    await this.riskController.recordSweepSuccess(input.accountId, {
      chainId: input.chainId,
      tokenId: input.tokenId,
      txHash: input.result.txHash,
    });
    await this.incrementAddressSwept(
      input.accountAddressId,
      input.result.amount,
    );
    await this.notifySweepCompleted(
      input.chainId,
      input.tokenId,
      input.fromAddress,
      input.result.amount,
      input.result.txHash,
    );

    logger.info(
      {
        chainId: input.chainId,
        tokenId: input.tokenId,
        accountAddressId: input.accountAddressId,
        fromAddress: input.fromAddress,
        sweepId,
        txHash: input.result.txHash,
        amount: input.result.amount,
      },
      "solana sweep confirmed",
    );

    return {
      sweepId,
      status: "confirmed",
      txHash: input.result.txHash,
      amount: input.result.amount,
    };
  }

  private async persistTonSweepResult(input: {
    accountId: string;
    accountAddressId: string;
    chainId: string;
    tokenId: string;
    fromAddress: string;
    toAddress: string;
    result:
      | {
          txHash?: string;
          amount: string;
          fee: string;
        }
      | {
          skipped: true;
          amount: string;
          reason: string;
        };
  }): Promise<SweepResult> {
    if ("skipped" in input.result) {
      const status =
        input.result.reason === "insufficient_balance_for_fee"
          ? "gas_insufficient"
          : input.result.reason === "ton_confirmation_timeout"
            ? "failed"
            : "skipped";
      logger.info(
        {
          chainId: input.chainId,
          tokenId: input.tokenId,
          accountAddressId: input.accountAddressId,
          fromAddress: input.fromAddress,
          status,
          reason: input.result.reason,
          amount: input.result.amount,
        },
        "ton sweep finished with non-confirmed status",
      );
      const sweepId = await this.insertSweep({
        accountAddressId: input.accountAddressId,
        chainId: input.chainId,
        tokenId: input.tokenId,
        fromAddress: input.fromAddress,
        toAddress: input.toAddress,
        amount: input.result.amount,
        status,
        failureReason: input.result.reason,
      });

      if (status !== "skipped") {
        await this.notifySweepFailed({
          chainId: input.chainId,
          tokenId: input.tokenId,
          fromAddress: input.fromAddress,
          reason: input.result.reason,
        });
        await this.riskController.recordSweepFailure(
          input.accountId,
          input.result.reason,
          {
            chainId: input.chainId,
            tokenId: input.tokenId,
          },
        );
      }

      return {
        sweepId,
        status,
        amount: input.result.amount,
      };
    }

    const createInput: InsertSweepInput = {
      accountAddressId: input.accountAddressId,
      chainId: input.chainId,
      tokenId: input.tokenId,
      fromAddress: input.fromAddress,
      toAddress: input.toAddress,
      amount: input.result.amount,
      status: "pending",
    };
    if (input.result.txHash !== undefined) {
      createInput.txHash = input.result.txHash;
    }
    const sweepId = await this.insertSweep(createInput);

    if (input.result.txHash) {
      await this.updateSweep(sweepId, {
        status: "broadcasted",
        txHash: input.result.txHash,
      });
    }

    const confirmedUpdate: {
      status: SweepStatus;
      txHash?: string;
      gasCost?: string;
    } = {
      status: "confirmed",
      gasCost: input.result.fee,
    };
    if (input.result.txHash !== undefined) {
      confirmedUpdate.txHash = input.result.txHash;
    }
    await this.updateSweep(sweepId, confirmedUpdate);

    const successMetadata: Record<string, unknown> = {
      chainId: input.chainId,
      tokenId: input.tokenId,
    };
    if (input.result.txHash !== undefined) {
      successMetadata.txHash = input.result.txHash;
    }
    await this.riskController.recordSweepSuccess(
      input.accountId,
      successMetadata,
    );
    await this.incrementAddressSwept(
      input.accountAddressId,
      input.result.amount,
    );
    await this.notifySweepCompleted(
      input.chainId,
      input.tokenId,
      input.fromAddress,
      input.result.amount,
      input.result.txHash,
    );

    logger.info(
      {
        chainId: input.chainId,
        tokenId: input.tokenId,
        accountAddressId: input.accountAddressId,
        fromAddress: input.fromAddress,
        sweepId,
        txHash: input.result.txHash,
        amount: input.result.amount,
      },
      "ton sweep confirmed",
    );

    const payload: SweepResult = {
      sweepId,
      status: "confirmed",
      amount: input.result.amount,
    };
    if (input.result.txHash !== undefined) {
      payload.txHash = input.result.txHash;
    }
    return payload;
  }

  private async persistTronSweepResult(input: {
    accountId: string;
    accountAddressId: string;
    chainId: string;
    tokenId: string;
    fromAddress: string;
    toAddress: string;
    result:
      | {
          txHash: string;
          amount: string;
          fee: string;
        }
      | {
          skipped: true;
          amount: string;
          reason: string;
        };
  }): Promise<SweepResult> {
    if ("skipped" in input.result) {
      const isResourceInsufficient =
        input.result.reason === "insufficient_balance_for_fee" ||
        input.result.reason.startsWith("tron_receipt_out_of_energy") ||
        input.result.reason.startsWith("tron_receipt_out_of_bandwidth");

      const status =
        isResourceInsufficient
          ? "gas_insufficient"
          : input.result.reason === "tron_confirmation_timeout" ||
              input.result.reason.startsWith("tron_receipt_")
            ? "failed"
            : "skipped";

      logger.info(
        {
          chainId: input.chainId,
          tokenId: input.tokenId,
          accountAddressId: input.accountAddressId,
          fromAddress: input.fromAddress,
          status,
          reason: input.result.reason,
          amount: input.result.amount,
        },
        "tron sweep finished with non-confirmed status",
      );

      const sweepId = await this.insertSweep({
        accountAddressId: input.accountAddressId,
        chainId: input.chainId,
        tokenId: input.tokenId,
        fromAddress: input.fromAddress,
        toAddress: input.toAddress,
        amount: input.result.amount,
        status,
        failureReason: input.result.reason,
      });

      if (status !== "skipped") {
        await this.notifySweepFailed({
          chainId: input.chainId,
          tokenId: input.tokenId,
          fromAddress: input.fromAddress,
          reason: input.result.reason,
        });
        await this.riskController.recordSweepFailure(
          input.accountId,
          input.result.reason,
          {
            chainId: input.chainId,
            tokenId: input.tokenId,
          },
        );
      }

      return {
        sweepId,
        status,
        amount: input.result.amount,
      };
    }

    const sweepId = await this.insertSweep({
      accountAddressId: input.accountAddressId,
      chainId: input.chainId,
      tokenId: input.tokenId,
      fromAddress: input.fromAddress,
      toAddress: input.toAddress,
      amount: input.result.amount,
      status: "pending",
      txHash: input.result.txHash,
    });

    await this.updateSweep(sweepId, {
      status: "broadcasted",
      txHash: input.result.txHash,
    });

    await this.updateSweep(sweepId, {
      status: "confirmed",
      txHash: input.result.txHash,
      gasCost: input.result.fee,
    });

    await this.riskController.recordSweepSuccess(input.accountId, {
      chainId: input.chainId,
      tokenId: input.tokenId,
      txHash: input.result.txHash,
    });
    await this.incrementAddressSwept(input.accountAddressId, input.result.amount);
    await this.notifySweepCompleted(
      input.chainId,
      input.tokenId,
      input.fromAddress,
      input.result.amount,
      input.result.txHash,
    );

    logger.info(
      {
        chainId: input.chainId,
        tokenId: input.tokenId,
        accountAddressId: input.accountAddressId,
        fromAddress: input.fromAddress,
        sweepId,
        txHash: input.result.txHash,
        amount: input.result.amount,
      },
      "tron sweep confirmed",
    );

    return {
      sweepId,
      status: "confirmed",
      txHash: input.result.txHash,
      amount: input.result.amount,
    };
  }

  async listHistory(limit = 20, offset = 0): Promise<SweepHistoryRecord[]> {
    const rows = await db
      .select({
        id: sweepTransactions.id,
        chainId: sweepTransactions.chainId,
        tokenId: sweepTransactions.tokenId,
        fromAddress: sweepTransactions.fromAddress,
        amount: sweepTransactions.amount,
        status: sweepTransactions.status,
        txHash: sweepTransactions.txHash,
        createdAt: sweepTransactions.createdAt,
      })
      .from(sweepTransactions)
      .orderBy(desc(sweepTransactions.createdAt))
      .limit(limit)
      .offset(offset);

    return rows.map((row) => ({
      id: row.id,
      chainId: row.chainId,
      tokenId: row.tokenId,
      fromAddress: row.fromAddress,
      amount: row.amount,
      status: row.status,
      txHash: row.txHash,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async getById(sweepId: string): Promise<SweepHistoryRecord> {
    const rows = await db
      .select({
        id: sweepTransactions.id,
        chainId: sweepTransactions.chainId,
        tokenId: sweepTransactions.tokenId,
        fromAddress: sweepTransactions.fromAddress,
        amount: sweepTransactions.amount,
        status: sweepTransactions.status,
        txHash: sweepTransactions.txHash,
        createdAt: sweepTransactions.createdAt,
      })
      .from(sweepTransactions)
      .where(eq(sweepTransactions.id, sweepId))
      .limit(1);

    const row = rows[0];
    if (!row) {
      throw new Error(`Sweep not found: ${sweepId}`);
    }

    return {
      id: row.id,
      chainId: row.chainId,
      tokenId: row.tokenId,
      fromAddress: row.fromAddress,
      amount: row.amount,
      status: row.status,
      txHash: row.txHash,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async getStats(): Promise<SweepStats> {
    const [totalRow] = await db
      .select({
        count: sql<number>`count(*)::int`,
        successCount: sql<number>`count(*) filter (where ${sweepTransactions.status} = 'confirmed')::int`,
        totalAmount: sql<string>`coalesce(sum((${sweepTransactions.amount})::numeric), 0)::text`,
      })
      .from(sweepTransactions);

    const byChainRows = await db
      .select({
        chainId: sweepTransactions.chainId,
        count: sql<number>`count(*)::int`,
        confirmedCount: sql<number>`count(*) filter (where ${sweepTransactions.status} = 'confirmed')::int`,
        totalAmount: sql<string>`coalesce(sum((${sweepTransactions.amount})::numeric), 0)::text`,
      })
      .from(sweepTransactions)
      .groupBy(sweepTransactions.chainId)
      .orderBy(desc(sql`count(*)`));

    const [last24hRow] = await db
      .select({
        count: sql<number>`count(*)::int`,
        confirmedCount: sql<number>`count(*) filter (where ${sweepTransactions.status} = 'confirmed')::int`,
        totalAmount: sql<string>`coalesce(sum((${sweepTransactions.amount})::numeric), 0)::text`,
      })
      .from(sweepTransactions)
      .where(sql`${sweepTransactions.createdAt} >= now() - interval '24 hour'`);

    const totalCount = totalRow?.count ?? 0;
    const successCount = totalRow?.successCount ?? 0;

    return {
      total: {
        count: totalCount,
        successCount,
        successRate: totalCount === 0 ? 0 : successCount / totalCount,
        totalAmount: totalRow?.totalAmount ?? "0",
      },
      byChain: byChainRows.map((row) => ({
        chainId: row.chainId,
        count: row.count,
        confirmedCount: row.confirmedCount,
        totalAmount: row.totalAmount,
      })),
      last24h: {
        count: last24hRow?.count ?? 0,
        confirmedCount: last24hRow?.confirmedCount ?? 0,
        totalAmount: last24hRow?.totalAmount ?? "0",
      },
    };
  }

  private async sweepNative(params: {
    accountId: string;
    accountAddressId: string;
    fromAddress: string;
    tokenId: string;
    chainId: string;
    collectorAddress: string;
    minSweepAmount: bigint;
    confirmations: number;
    signer: Wallet;
  }): Promise<SweepResult> {
    const startedAt = process.hrtime.bigint();
    const provider = params.signer.provider;
    if (!provider) {
      throw new Error("Signer provider is required");
    }

    logger.info(
      {
        chainId: params.chainId,
        tokenId: params.tokenId,
        accountAddressId: params.accountAddressId,
        fromAddress: params.fromAddress,
        minSweepAmount: params.minSweepAmount.toString(),
      },
      "evm native sweep started",
    );

    const balance = await provider.getBalance(params.fromAddress, "pending");
    if (balance < params.minSweepAmount) {
      logger.info(
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
          accountAddressId: params.accountAddressId,
          balance: balance.toString(),
          minSweepAmount: params.minSweepAmount.toString(),
        },
        "evm native sweep skipped because balance is below threshold",
      );
      const sweepId = await this.insertSweep({
        accountAddressId: params.accountAddressId,
        chainId: params.chainId,
        tokenId: params.tokenId,
        fromAddress: params.fromAddress,
        toAddress: params.collectorAddress,
        amount: balance.toString(),
        status: "skipped",
        failureReason: "below_min_sweep_amount",
      });

      return { sweepId, status: "skipped", amount: balance.toString() };
    }

    const feeData = await provider.getFeeData();
    const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;

    if (!gasPrice) {
      throw new Error("Cannot determine gas price");
    }

    const feeOverrides =
      feeData.maxFeePerGas && feeData.maxPriorityFeePerGas
        ? {
            maxFeePerGas: feeData.maxFeePerGas,
            maxPriorityFeePerGas: feeData.maxPriorityFeePerGas,
          }
        : { gasPrice };

    let gasLimit = 21000n;
    try {
      const estimatedGas = await provider.estimateGas({
        from: params.fromAddress,
        to: params.collectorAddress,
        value: 0n,
        ...feeOverrides,
      });
      if (estimatedGas > 0n) {
        gasLimit = estimatedGas;
      }
    } catch (error) {
      logger.warn(
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
          accountAddressId: params.accountAddressId,
          error,
        },
        "failed to estimate gas for evm native sweep, using fallback gas limit",
      );
    }

    const safetyBuffer = this.computeNativeSweepSafetyBufferWei(gasPrice);

    const gasCost = gasLimit * gasPrice;
    const netAmount = balance - gasCost - safetyBuffer;

    if (netAmount <= 0n) {
      logger.info(
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
          accountAddressId: params.accountAddressId,
          balance: balance.toString(),
          gasCost: gasCost.toString(),
          safetyBuffer: safetyBuffer.toString(),
          netAmount: netAmount.toString(),
        },
        "evm native sweep stopped because fee exceeds balance",
      );
      const sweepId = await this.insertSweep({
        accountAddressId: params.accountAddressId,
        chainId: params.chainId,
        tokenId: params.tokenId,
        fromAddress: params.fromAddress,
        toAddress: params.collectorAddress,
        amount: "0",
        status: "gas_insufficient",
        failureReason: "insufficient_balance_for_fee",
      });

      await this.notifySweepFailed({
        chainId: params.chainId,
        tokenId: params.tokenId,
        fromAddress: params.fromAddress,
        reason: "insufficient_balance_for_fee",
      });

      return { sweepId, status: "gas_insufficient", amount: "0" };
    }

    const sweepId = await this.insertSweep({
      accountAddressId: params.accountAddressId,
      chainId: params.chainId,
      tokenId: params.tokenId,
      fromAddress: params.fromAddress,
      toAddress: params.collectorAddress,
      amount: netAmount.toString(),
      status: "pending",
    });

    try {
      let sendAmount = netAmount;
      let tx: Awaited<ReturnType<Wallet["sendTransaction"]>> | undefined;

      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          tx = await params.signer.sendTransaction({
            to: params.collectorAddress,
            value: sendAmount,
            gasLimit,
            ...feeOverrides,
          });
          break;
        } catch (error) {
          if (!this.isInsufficientFundsError(error) || attempt === 2) {
            throw error;
          }

          const overshot = this.extractInsufficientFundsOvershotWei(error);
          const reduction = (overshot ?? 0n) + safetyBuffer;
          if (sendAmount <= reduction) {
            throw error;
          }

          const reducedAmount = sendAmount - reduction;
          logger.warn(
            {
              chainId: params.chainId,
              tokenId: params.tokenId,
              accountAddressId: params.accountAddressId,
              previousAmount: sendAmount.toString(),
              nextAmount: reducedAmount.toString(),
              reduction: reduction.toString(),
              overshot: overshot?.toString(),
            },
            "retrying evm native sweep with reduced transfer amount",
          );
          sendAmount = reducedAmount;
        }
      }

      if (!tx) {
        throw new Error("failed to send evm native sweep transaction");
      }

      await this.updateSweep(sweepId, {
        status: "broadcasted",
        txHash: tx.hash,
        amount: sendAmount.toString(),
      });

      logger.info(
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
          accountAddressId: params.accountAddressId,
          sweepId,
          txHash: tx.hash,
          amount: sendAmount.toString(),
        },
        "evm native sweep broadcasted",
      );

      const receipt = await tx.wait(params.confirmations);
      if (!receipt || receipt.status !== 1) {
        await this.updateSweep(sweepId, {
          status: "failed",
          failureReason: "transaction_reverted_or_timeout",
          txHash: tx.hash,
        });
        await this.notifySweepFailed({
          chainId: params.chainId,
          tokenId: params.tokenId,
          fromAddress: params.fromAddress,
          reason: "transaction_reverted_or_timeout",
          txHash: tx.hash,
        });
        logger.error(
          {
            chainId: params.chainId,
            tokenId: params.tokenId,
            accountAddressId: params.accountAddressId,
            sweepId,
            txHash: tx.hash,
          },
          "evm native sweep failed after broadcast",
        );
        return {
          sweepId,
          status: "failed",
          txHash: tx.hash,
          amount: sendAmount.toString(),
        };
      }

      const actualGasPrice = receipt.gasPrice ?? gasPrice;
      const actualGasCost = receipt.gasUsed * actualGasPrice;

      await this.updateSweep(sweepId, {
        status: "confirmed",
        txHash: tx.hash,
        gasUsed: receipt.gasUsed.toString(),
        gasCost: actualGasCost.toString(),
      });
      await this.riskController.recordSweepSuccess(params.accountId, {
        chainId: params.chainId,
        tokenId: params.tokenId,
        txHash: tx.hash,
      });
      await this.incrementAddressSwept(
        params.accountAddressId,
        sendAmount.toString(),
      );
      await this.notifySweepCompleted(
        params.chainId,
        params.tokenId,
        params.fromAddress,
        sendAmount.toString(),
        tx.hash,
      );

      logger.info(
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
          accountAddressId: params.accountAddressId,
          sweepId,
          txHash: tx.hash,
          amount: sendAmount.toString(),
          gasUsed: receipt.gasUsed.toString(),
          gasCost: actualGasCost.toString(),
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
        },
        "evm native sweep confirmed",
      );

      return {
        sweepId,
        status: "confirmed",
        txHash: tx.hash,
        amount: sendAmount.toString(),
      };
    } catch (error) {
      await this.riskController.recordSweepFailure(
        params.accountId,
        error instanceof Error ? error.message : "unknown_error",
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
        },
      );
      await this.updateSweep(sweepId, {
        status: "failed",
        failureReason: error instanceof Error ? error.message : "unknown_error",
      });
      await this.notifySweepFailed({
        chainId: params.chainId,
        tokenId: params.tokenId,
        fromAddress: params.fromAddress,
        reason: error instanceof Error ? error.message : "unknown_error",
      });
      logger.error(
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
          accountAddressId: params.accountAddressId,
          sweepId,
          amount: netAmount.toString(),
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          error,
        },
        "evm native sweep failed",
      );
      return {
        sweepId,
        status: "failed",
        amount: netAmount.toString(),
      };
    }
  }

  private isInsufficientFundsError(error: unknown): boolean {
    if (!(error instanceof Error)) {
      return false;
    }

    const message = error.message.toLowerCase();
    return (
      message.includes("insufficient funds") ||
      message.includes("insufficient balance") ||
      message.includes("intrinsic transaction cost")
    );
  }

  private extractInsufficientFundsOvershotWei(error: unknown): bigint | null {
    if (!(error instanceof Error)) {
      return null;
    }

    const match = /overshot\s+(\d+)/i.exec(error.message);
    if (!match?.[1]) {
      return null;
    }

    try {
      return BigInt(match[1]);
    } catch {
      return null;
    }
  }

  private computeNativeSweepSafetyBufferWei(gasPrice: bigint): bigint {
    const minimumBuffer = 1000n;
    return gasPrice > minimumBuffer ? gasPrice : minimumBuffer;
  }

  private async sweepErc20(params: {
    accountId: string;
    accountAddressId: string;
    fromAddress: string;
    tokenId: string;
    chainId: string;
    collectorAddress: string;
    minSweepAmount: bigint;
    contractAddress: string;
    confirmations: number;
    signer: Wallet;
  }): Promise<SweepResult> {
    const startedAt = process.hrtime.bigint();
    const provider = params.signer.provider;
    if (!provider) {
      throw new Error("Signer provider is required");
    }

    logger.info(
      {
        chainId: params.chainId,
        tokenId: params.tokenId,
        accountAddressId: params.accountAddressId,
        fromAddress: params.fromAddress,
        minSweepAmount: params.minSweepAmount.toString(),
        contractAddress: params.contractAddress,
      },
      "evm token sweep started",
    );

    const contract = new Contract(
      params.contractAddress,
      ERC20_ABI,
      params.signer,
    );
    const balanceOf = contract.getFunction("balanceOf");
    const transfer = contract.getFunction("transfer");
    const tokenBalance = (await balanceOf(params.fromAddress)) as bigint;

    if (tokenBalance < params.minSweepAmount) {
      logger.info(
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
          accountAddressId: params.accountAddressId,
          tokenBalance: tokenBalance.toString(),
          minSweepAmount: params.minSweepAmount.toString(),
        },
        "evm token sweep skipped because token balance is below threshold",
      );
      const sweepId = await this.insertSweep({
        accountAddressId: params.accountAddressId,
        chainId: params.chainId,
        tokenId: params.tokenId,
        fromAddress: params.fromAddress,
        toAddress: params.collectorAddress,
        amount: tokenBalance.toString(),
        status: "skipped",
        failureReason: "below_min_sweep_amount",
      });

      return { sweepId, status: "skipped", amount: tokenBalance.toString() };
    }

    const feeData = await provider.getFeeData();
    const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
    if (!gasPrice) {
      throw new Error("Cannot determine gas price");
    }

    const estimatedGas = (await transfer.estimateGas(
      params.collectorAddress,
      tokenBalance,
    )) as bigint;
    const estimatedGasCost = estimatedGas * gasPrice;

    const nativeBalance = await provider.getBalance(params.fromAddress);
    if (nativeBalance <= estimatedGasCost) {
      logger.info(
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
          accountAddressId: params.accountAddressId,
          tokenBalance: tokenBalance.toString(),
          nativeBalance: nativeBalance.toString(),
          estimatedGasCost: estimatedGasCost.toString(),
        },
        "evm token sweep stopped because native gas balance is insufficient",
      );
      const sweepId = await this.insertSweep({
        accountAddressId: params.accountAddressId,
        chainId: params.chainId,
        tokenId: params.tokenId,
        fromAddress: params.fromAddress,
        toAddress: params.collectorAddress,
        amount: tokenBalance.toString(),
        status: "gas_insufficient",
        failureReason: "insufficient_native_balance_for_gas",
      });

      await this.notifySweepFailed({
        chainId: params.chainId,
        tokenId: params.tokenId,
        fromAddress: params.fromAddress,
        reason: "insufficient_native_balance_for_gas",
      });

      return {
        sweepId,
        status: "gas_insufficient",
        amount: tokenBalance.toString(),
      };
    }

    const sweepId = await this.insertSweep({
      accountAddressId: params.accountAddressId,
      chainId: params.chainId,
      tokenId: params.tokenId,
      fromAddress: params.fromAddress,
      toAddress: params.collectorAddress,
      amount: tokenBalance.toString(),
      status: "pending",
    });

    try {
      const tx = await transfer(params.collectorAddress, tokenBalance, {
        gasLimit: estimatedGas,
        ...(feeData.maxFeePerGas && feeData.maxPriorityFeePerGas
          ? {
              maxFeePerGas: feeData.maxFeePerGas,
              maxPriorityFeePerGas: feeData.maxPriorityFeePerGas,
            }
          : { gasPrice }),
      });

      await this.updateSweep(sweepId, {
        status: "broadcasted",
        txHash: tx.hash,
      });

      logger.info(
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
          accountAddressId: params.accountAddressId,
          sweepId,
          txHash: tx.hash,
          amount: tokenBalance.toString(),
        },
        "evm token sweep broadcasted",
      );

      const receipt = await tx.wait(params.confirmations);
      if (!receipt || receipt.status !== 1) {
        await this.updateSweep(sweepId, {
          status: "failed",
          failureReason: "transaction_reverted_or_timeout",
          txHash: tx.hash,
        });
        await this.notifySweepFailed({
          chainId: params.chainId,
          tokenId: params.tokenId,
          fromAddress: params.fromAddress,
          reason: "transaction_reverted_or_timeout",
          txHash: tx.hash,
        });
        logger.error(
          {
            chainId: params.chainId,
            tokenId: params.tokenId,
            accountAddressId: params.accountAddressId,
            sweepId,
            txHash: tx.hash,
          },
          "evm token sweep failed after broadcast",
        );
        return {
          sweepId,
          status: "failed",
          txHash: tx.hash,
          amount: tokenBalance.toString(),
        };
      }

      const actualGasPrice = receipt.gasPrice ?? gasPrice;
      const actualGasCost = receipt.gasUsed * actualGasPrice;

      await this.updateSweep(sweepId, {
        status: "confirmed",
        txHash: tx.hash,
        gasUsed: receipt.gasUsed.toString(),
        gasCost: actualGasCost.toString(),
      });
      await this.riskController.recordSweepSuccess(params.accountId, {
        chainId: params.chainId,
        tokenId: params.tokenId,
        txHash: tx.hash,
      });
      await this.incrementAddressSwept(
        params.accountAddressId,
        tokenBalance.toString(),
      );
      await this.notifySweepCompleted(
        params.chainId,
        params.tokenId,
        params.fromAddress,
        tokenBalance.toString(),
        tx.hash,
      );

      logger.info(
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
          accountAddressId: params.accountAddressId,
          sweepId,
          txHash: tx.hash,
          amount: tokenBalance.toString(),
          gasUsed: receipt.gasUsed.toString(),
          gasCost: actualGasCost.toString(),
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
        },
        "evm token sweep confirmed",
      );

      return {
        sweepId,
        status: "confirmed",
        txHash: tx.hash,
        amount: tokenBalance.toString(),
      };
    } catch (error) {
      await this.riskController.recordSweepFailure(
        params.accountId,
        error instanceof Error ? error.message : "unknown_error",
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
        },
      );
      await this.updateSweep(sweepId, {
        status: "failed",
        failureReason: error instanceof Error ? error.message : "unknown_error",
      });
      await this.notifySweepFailed({
        chainId: params.chainId,
        tokenId: params.tokenId,
        fromAddress: params.fromAddress,
        reason: error instanceof Error ? error.message : "unknown_error",
      });
      logger.error(
        {
          chainId: params.chainId,
          tokenId: params.tokenId,
          accountAddressId: params.accountAddressId,
          sweepId,
          amount: tokenBalance.toString(),
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          error,
        },
        "evm token sweep failed",
      );
      return {
        sweepId,
        status: "failed",
        amount: tokenBalance.toString(),
      };
    }
  }

  private resolveBitcoinNetwork(chainId: string): typeof networks.bitcoin {
    const normalized = chainId.toLowerCase();
    if (
      normalized.includes("test") ||
      normalized.includes("signet") ||
      normalized.includes("regtest")
    ) {
      return networks.testnet;
    }

    return networks.bitcoin;
  }

  private async notifySweepCompleted(
    chainId: string,
    tokenId: string,
    fromAddress: string,
    amount: string,
    txHash?: string,
  ): Promise<void> {
    const metadata: Record<string, unknown> = {
      chainId,
      tokenId,
      amount,
      fromAddress,
    };
    if (txHash !== undefined) {
      metadata.txHash = txHash;
    }

    await this.alertService.notify({
      severity: "info",
      event: "sweep.completed",
      title: `Sweep confirmed: ${chainId}/${tokenId}`,
      message: `Sweep confirmed for ${fromAddress}, amount=${amount}`,
      metadata,
    });
  }

  private async notifySweepFailed(input: {
    chainId: string;
    tokenId: string;
    fromAddress: string;
    reason: string;
    txHash?: string;
  }): Promise<void> {
    await this.alertService.notify({
      severity: "warning",
      event: "sweep.failed",
      title: `Sweep failed: ${input.chainId}/${input.tokenId}`,
      message: input.reason,
      metadata: {
        chainId: input.chainId,
        tokenId: input.tokenId,
        fromAddress: input.fromAddress,
        txHash: input.txHash,
      },
    });
  }

  private resolvePrivateKey(
    keyType: "private_key" | "mnemonic" | "wif",
    secretBuffer: Buffer,
    derivationPath: string | null,
    defaultDerivationPath = "m/44'/60'/0'/0/0",
  ): string {
    const secret = secretBuffer.toString("utf8").trim();

    if (keyType === "private_key") {
      return secret.startsWith("0x") ? secret : `0x${secret}`;
    }

    if (keyType === "mnemonic") {
      const wallet = HDNodeWallet.fromPhrase(
        secret,
        undefined,
        derivationPath ?? defaultDerivationPath,
      );
      return wallet.privateKey;
    }

    throw new Error(
      `Unsupported key type for current sweep implementation: ${keyType}`,
    );
  }

  private async insertSweep(input: InsertSweepInput): Promise<string> {
    const row = await db
      .insert(sweepTransactions)
      .values({
        id: randomUUID(),
        accountAddressId: input.accountAddressId,
        chainId: input.chainId,
        tokenId: input.tokenId,
        fromAddress: input.fromAddress,
        toAddress: input.toAddress,
        amount: input.amount,
        txHash: input.txHash ?? null,
        gasUsed: input.gasUsed ?? null,
        gasCost: input.gasCost ?? null,
        status: input.status,
        failureReason: input.failureReason ?? null,
        retryCount: 0,
      })
      .returning({ id: sweepTransactions.id });

    const created = row[0];
    if (!created) {
      throw new Error("Failed to create sweep transaction");
    }

    return created.id;
  }

  private async updateSweep(
    sweepId: string,
    input: {
      status: SweepStatus;
      txHash?: string;
      amount?: string;
      gasUsed?: string;
      gasCost?: string;
      failureReason?: string;
    },
  ): Promise<void> {
    const payload: Partial<typeof sweepTransactions.$inferInsert> = {
      status: input.status,
    };

    if (input.txHash) {
      payload.txHash = input.txHash;
    }
    if (input.amount) {
      payload.amount = input.amount;
    }
    if (input.gasUsed) {
      payload.gasUsed = input.gasUsed;
    }
    if (input.gasCost) {
      payload.gasCost = input.gasCost;
    }
    if (input.failureReason) {
      payload.failureReason = input.failureReason;
    }
    if (input.status === "confirmed") {
      payload.confirmedAt = new Date();
    }

    await db
      .update(sweepTransactions)
      .set(payload)
      .where(eq(sweepTransactions.id, sweepId));
  }

  private async incrementAddressSwept(
    accountAddressId: string,
    amount: string,
  ): Promise<void> {
    await db
      .update(accountAddresses)
      .set({
        totalSweptAmount: sql`(((${accountAddresses.totalSweptAmount})::numeric + (${amount})::numeric)::text)`,
        sweepCount: sql`${accountAddresses.sweepCount} + 1`,
      })
      .where(eq(accountAddresses.id, accountAddressId));
  }
}
