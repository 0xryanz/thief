import { randomUUID } from "node:crypto";

import { validateMnemonic } from "bip39";
import { ECPairFactory } from "ecpair";
import { and, asc, eq, ilike } from "drizzle-orm";
import { HDNodeWallet, Wallet } from "ethers";
import * as ecc from "tiny-secp256k1";
import { networks, payments } from "bitcoinjs-lib";
import { SolanaAdapter } from "../../adapters/solana/solana-adapter.js";
import { TronAdapter } from "../../adapters/tron/tron-adapter.js";
import { SuiAdapter } from "../../adapters/sui/sui-adapter.js";
import { TonAdapter } from "../../adapters/ton/ton-adapter.js";

import { db } from "../../db/client.js";
import { accountAddresses, accounts, chains } from "../../db/schema.js";
import { encryptSecret } from "../../lib/crypto.js";
import type { ChainType, KeyType, RiskStatus } from "../../types/domain.js";

const DEFAULT_EVM_DERIVATION_PATH = "m/44'/60'/0'/0/0";
const DEFAULT_BTC_DERIVATION_PATH = "m/84'/0'/0'/0/0";
const DEFAULT_TRON_DERIVATION_PATH = "m/44'/195'/0'/0/0";
const ECPair = ECPairFactory(ecc);
const solanaAdapter = new SolanaAdapter();
const tronAdapter = new TronAdapter();
const suiAdapter = new SuiAdapter();
const tonAdapter = new TonAdapter();

export interface ImportAccountInput {
  keyType: KeyType;
  secret: string;
  label?: string;
  derivationPath?: string;
  chainIds?: string[];
  maxAddressCount?: number;
  gapLimit?: number;
}

export interface AccountView {
  id: string;
  label: string | null;
  keyType: KeyType;
  riskScore: number;
  riskStatus: RiskStatus;
  createdAt: string;
  addresses: Array<{
    id: string;
    chainId: string;
    address: string;
    derivationPath: string | null;
    scanEnabled: boolean;
    lastScannedAt: string | null;
  }>;
}

export interface AccountSecretRecord {
  id: string;
  keyType: KeyType;
  encryptedKey: string;
  keyIv: string;
  keyTag: string;
}

export interface AccountAddressRecord {
  id: string;
  accountId: string;
  chainId: string;
  address: string;
  derivationPath: string | null;
  scanEnabled: boolean;
  lastScannedAt: string | null;
  totalSweptAmount: string;
  sweepCount: number;
}

export class AccountService {
  async importAccount(input: ImportAccountInput): Promise<AccountView> {
    const normalizedSecret = input.secret.trim();
    const targetChains = await this.resolveTargetChains(
      input.chainIds,
      input.keyType,
    );

    if (targetChains.length === 0) {
      throw new Error("No target chains found. Add an enabled chain first.");
    }

    const addressesByChain = new Map<
      string,
      Array<{ address: string; derivationPath: string | null }>
    >();
    for (const chain of targetChains) {
      const derived = this.deriveAddressesForChain(
        input.keyType,
        normalizedSecret,
        input,
        chain.chainType,
      );
      if (derived.length === 0) {
        throw new Error(`No addresses derived for chain ${chain.id}`);
      }

      addressesByChain.set(chain.id, derived);
      await this.assertAddressesNotImported(
        chain.id,
        derived.map((item) => item.address),
      );
    }

    const accountId = randomUUID();
    const encrypted = encryptSecret(normalizedSecret);

    await db.transaction(async (tx) => {
      await tx.insert(accounts).values({
        id: accountId,
        label: input.label ?? null,
        keyType: input.keyType,
        encryptedKey: encrypted.encryptedKey,
        keyIv: encrypted.keyIv,
        keyTag: encrypted.keyTag,
        riskScore: 100,
        riskStatus: "active",
        failureCount: 0,
        updatedAt: new Date(),
      });

      for (const chain of targetChains) {
        const derived = addressesByChain.get(chain.id) ?? [];
        for (const item of derived) {
          await tx.insert(accountAddresses).values({
            id: randomUUID(),
            accountId,
            chainId: chain.id,
            address: item.address,
            derivationPath: item.derivationPath,
            scanEnabled: true,
            totalSweptAmount: "0",
            sweepCount: 0,
          });
        }
      }
    });

    return this.getAccountById(accountId);
  }

  async listAccounts(): Promise<AccountView[]> {
    const rows = await db.select().from(accounts).orderBy(accounts.createdAt);
    const result: AccountView[] = [];
    for (const row of rows) {
      result.push(await this.toAccountView(row));
    }
    return result;
  }

  async getAccountById(accountId: string): Promise<AccountView> {
    const row = await db
      .select()
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .limit(1);
    const found = row[0];
    if (!found) {
      throw new Error(`Account not found: ${accountId}`);
    }

    return this.toAccountView(found);
  }

  async getAccountSecretRecord(
    accountId: string,
  ): Promise<AccountSecretRecord> {
    const row = await db
      .select()
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .limit(1);
    const found = row[0];

    if (!found) {
      throw new Error(`Account not found: ${accountId}`);
    }

    return {
      id: found.id,
      keyType: found.keyType,
      encryptedKey: found.encryptedKey,
      keyIv: found.keyIv,
      keyTag: found.keyTag,
    };
  }

  async getAddressById(
    accountAddressId: string,
  ): Promise<AccountAddressRecord> {
    const row = await db
      .select()
      .from(accountAddresses)
      .where(eq(accountAddresses.id, accountAddressId))
      .limit(1);
    const found = row[0];

    if (!found) {
      throw new Error(`Account address not found: ${accountAddressId}`);
    }

    return this.mapAddress(found);
  }

  async listAddressesByAccount(
    accountId: string,
  ): Promise<AccountAddressRecord[]> {
    const rows = await db
      .select()
      .from(accountAddresses)
      .where(eq(accountAddresses.accountId, accountId))
      .orderBy(asc(accountAddresses.chainId), asc(accountAddresses.address));

    return rows.map((row) => this.mapAddress(row));
  }

  async removeAccount(accountId: string): Promise<void> {
    const result = await db.delete(accounts).where(eq(accounts.id, accountId));

    if (result.rowCount === 0) {
      throw new Error(`Account not found: ${accountId}`);
    }
  }

  async listScannableAddressesByChain(
    chainId: string,
  ): Promise<AccountAddressRecord[]> {
    const rows = await db
      .select()
      .from(accountAddresses)
      .where(
        and(
          eq(accountAddresses.chainId, chainId),
          eq(accountAddresses.scanEnabled, true),
        ),
      )
      .orderBy(asc(accountAddresses.lastScannedAt));

    return rows.map((row) => this.mapAddress(row));
  }

  async touchLastScanned(
    accountAddressId: string,
    atIso: string,
  ): Promise<void> {
    await db
      .update(accountAddresses)
      .set({
        lastScannedAt: new Date(atIso),
      })
      .where(eq(accountAddresses.id, accountAddressId));
  }

  private async resolveTargetChains(
    chainIds: string[] | undefined,
    keyType: KeyType,
  ): Promise<Array<{ id: string; chainType: ChainType }>> {
    if (chainIds && chainIds.length > 0) {
      const rows = await db
        .select({ id: chains.id, chainType: chains.chainType })
        .from(chains)
        .where(eq(chains.enabled, true));

      const selected = new Set(chainIds);
      return rows.filter((row) => selected.has(row.id));
    }

    const rows = await db
      .select({ id: chains.id, chainType: chains.chainType })
      .from(chains)
      .where(eq(chains.enabled, true))
      .orderBy(asc(chains.id));

    if (keyType === "wif") {
      return rows.filter((row) => row.chainType === "utxo");
    }

    if (keyType === "private_key") {
      return rows.filter(
        (row) => row.chainType === "evm" || row.chainType === "tron",
      );
    }

    return rows.filter(
      (row) =>
        row.chainType === "evm" ||
        row.chainType === "utxo" ||
        row.chainType === "tron",
    );
  }

  private deriveAddressesForChain(
    keyType: KeyType,
    secret: string,
    input: ImportAccountInput,
    chainType: ChainType,
  ): Array<{ address: string; derivationPath: string | null }> {
    if (chainType === "evm") {
      return this.deriveEvmAddresses(keyType, secret, input);
    }

    if (chainType === "utxo") {
      return this.deriveUtxoAddresses(keyType, secret, input);
    }

    if (chainType === "solana") {
      return this.deriveSolanaAddresses(keyType, secret);
    }

    if (chainType === "sui") {
      return this.deriveSuiAddresses(keyType, secret);
    }

    if (chainType === "tron") {
      return this.deriveTronAddresses(keyType, secret, input);
    }

    return this.deriveTonAddresses(keyType, secret);
  }

  private deriveEvmAddresses(
    keyType: KeyType,
    secret: string,
    input: ImportAccountInput,
  ): Array<{ address: string; derivationPath: string | null }> {
    if (keyType === "private_key") {
      const wallet = new Wallet(this.normalizePrivateKey(secret));
      return [{ address: wallet.address, derivationPath: null }];
    }

    if (keyType !== "mnemonic") {
      throw new Error(`Key type ${keyType} is not supported for EVM chains`);
    }

    if (!validateMnemonic(secret)) {
      throw new Error("Invalid mnemonic");
    }

    const maxAddressCount = Math.max(
      1,
      Math.min(input.maxAddressCount ?? 1, 100),
    );
    const basePath = input.derivationPath ?? DEFAULT_EVM_DERIVATION_PATH;
    const results: Array<{ address: string; derivationPath: string | null }> =
      [];

    for (let index = 0; index < maxAddressCount; index += 1) {
      const derivationPath = this.resolveIndexedPath(basePath, index);
      const wallet = HDNodeWallet.fromPhrase(secret, undefined, derivationPath);
      results.push({
        address: wallet.address,
        derivationPath,
      });
    }

    return this.deduplicateAddresses(results);
  }

  private deriveUtxoAddresses(
    keyType: KeyType,
    secret: string,
    input: ImportAccountInput,
  ): Array<{ address: string; derivationPath: string | null }> {
    if (keyType === "wif") {
      const pair = ECPair.fromWIF(secret, networks.bitcoin);
      const payment = payments.p2wpkh({
        pubkey: Buffer.from(pair.publicKey),
        network: networks.bitcoin,
      });
      if (!payment.address) {
        throw new Error("Failed to derive BTC address from WIF");
      }
      return [{ address: payment.address, derivationPath: null }];
    }

    if (keyType !== "mnemonic") {
      throw new Error(`Key type ${keyType} is not supported for UTXO chains`);
    }

    if (!validateMnemonic(secret)) {
      throw new Error("Invalid mnemonic");
    }

    const maxAddressCount = Math.max(
      1,
      Math.min(input.maxAddressCount ?? 1, 100),
    );
    const basePath = input.derivationPath ?? DEFAULT_BTC_DERIVATION_PATH;
    const results: Array<{ address: string; derivationPath: string | null }> =
      [];

    for (let index = 0; index < maxAddressCount; index += 1) {
      const derivationPath = this.resolveIndexedPath(basePath, index);
      const wallet = HDNodeWallet.fromPhrase(secret, undefined, derivationPath);
      const pair = ECPair.fromPrivateKey(
        Buffer.from(wallet.privateKey.slice(2), "hex"),
        {
          network: networks.bitcoin,
        },
      );
      const payment = payments.p2wpkh({
        pubkey: Buffer.from(pair.publicKey),
        network: networks.bitcoin,
      });
      if (!payment.address) {
        throw new Error(
          `Failed to derive BTC address for path ${derivationPath}`,
        );
      }
      results.push({
        address: payment.address,
        derivationPath,
      });
    }

    return this.deduplicateAddresses(results);
  }

  private deriveSolanaAddresses(
    keyType: KeyType,
    secret: string,
  ): Array<{ address: string; derivationPath: string | null }> {
    if (keyType !== "private_key") {
      throw new Error(
        "Only private_key mode is supported for Solana account import currently",
      );
    }

    const address = solanaAdapter.deriveAddressFromPrivateSecret(secret);
    if (address.length < 20) {
      throw new Error("Invalid Solana private key");
    }

    return [{ address, derivationPath: null }];
  }

  private deriveTonAddresses(
    keyType: KeyType,
    secret: string,
  ): Array<{ address: string; derivationPath: string | null }> {
    if (keyType !== "private_key") {
      throw new Error(
        "Only private_key mode is supported for TON account import currently",
      );
    }

    const address = tonAdapter.deriveAddressFromPrivateSecret(secret);
    if (address.length < 20) {
      throw new Error("Invalid TON private key");
    }

    return [{ address, derivationPath: null }];
  }

  private deriveSuiAddresses(
    keyType: KeyType,
    secret: string,
  ): Array<{ address: string; derivationPath: string | null }> {
    if (keyType !== "private_key") {
      throw new Error(
        "Only private_key mode is supported for Sui account import currently",
      );
    }

    const address = suiAdapter.deriveAddressFromPrivateSecret(secret);
    if (address.length < 20) {
      throw new Error("Invalid Sui private key");
    }

    return [{ address, derivationPath: null }];
  }

  private deriveTronAddresses(
    keyType: KeyType,
    secret: string,
    input: ImportAccountInput,
  ): Array<{ address: string; derivationPath: string | null }> {
    if (keyType === "private_key") {
      const address = tronAdapter.deriveAddressFromPrivateSecret(secret);
      if (address.length < 20) {
        throw new Error("Invalid TRON private key");
      }

      return [{ address, derivationPath: null }];
    }

    if (keyType !== "mnemonic") {
      throw new Error(
        `Key type ${keyType} is not supported for TRON chains`,
      );
    }

    if (!validateMnemonic(secret)) {
      throw new Error("Invalid mnemonic");
    }

    const maxAddressCount = Math.max(
      1,
      Math.min(input.maxAddressCount ?? 1, 100),
    );
    const basePath = input.derivationPath ?? DEFAULT_TRON_DERIVATION_PATH;
    const results: Array<{ address: string; derivationPath: string | null }> =
      [];

    for (let index = 0; index < maxAddressCount; index += 1) {
      const derivationPath = this.resolveIndexedPath(basePath, index);
      const wallet = HDNodeWallet.fromPhrase(secret, undefined, derivationPath);
      const address = tronAdapter.deriveAddressFromPrivateSecret(
        wallet.privateKey,
      );
      if (address.length < 20) {
        throw new Error(
          `Failed to derive TRON address for path ${derivationPath}`,
        );
      }
      results.push({
        address,
        derivationPath,
      });
    }

    return this.deduplicateAddresses(results);
  }

  private resolveIndexedPath(basePath: string, index: number): string {
    if (basePath.includes("{index}")) {
      return basePath.replaceAll("{index}", String(index));
    }

    if (/\/\d+$/.test(basePath)) {
      return basePath.replace(/\/\d+$/, `/${index}`);
    }

    return `${basePath}/${index}`;
  }

  private deduplicateAddresses(
    items: Array<{ address: string; derivationPath: string | null }>,
  ): Array<{ address: string; derivationPath: string | null }> {
    const seen = new Set<string>();
    const result: Array<{ address: string; derivationPath: string | null }> =
      [];
    for (const item of items) {
      const key = item.address.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      result.push(item);
    }

    return result;
  }

  private async assertAddressesNotImported(
    chainId: string,
    addresses: string[],
  ): Promise<void> {
    for (const address of addresses) {
      const existing = await db
        .select({ id: accountAddresses.id })
        .from(accountAddresses)
        .where(
          and(
            eq(accountAddresses.chainId, chainId),
            ilike(accountAddresses.address, address),
          ),
        )
        .limit(1);

      if (existing.length > 0) {
        throw new Error(
          `Address already imported on chain ${chainId}: ${address}`,
        );
      }
    }
  }

  private normalizePrivateKey(privateKey: string): string {
    return privateKey.startsWith("0x") ? privateKey : `0x${privateKey}`;
  }

  private async toAccountView(
    row: typeof accounts.$inferSelect,
  ): Promise<AccountView> {
    const rows = await db
      .select()
      .from(accountAddresses)
      .where(eq(accountAddresses.accountId, row.id))
      .orderBy(asc(accountAddresses.chainId), asc(accountAddresses.address));

    return {
      id: row.id,
      label: row.label,
      keyType: row.keyType,
      riskScore: row.riskScore,
      riskStatus: row.riskStatus,
      createdAt: row.createdAt.toISOString(),
      addresses: rows.map((addressRow) => ({
        id: addressRow.id,
        chainId: addressRow.chainId,
        address: addressRow.address,
        derivationPath: addressRow.derivationPath,
        scanEnabled: addressRow.scanEnabled,
        lastScannedAt: addressRow.lastScannedAt
          ? addressRow.lastScannedAt.toISOString()
          : null,
      })),
    };
  }

  private mapAddress(
    row: typeof accountAddresses.$inferSelect,
  ): AccountAddressRecord {
    return {
      id: row.id,
      accountId: row.accountId,
      chainId: row.chainId,
      address: row.address,
      derivationPath: row.derivationPath,
      scanEnabled: row.scanEnabled,
      lastScannedAt: row.lastScannedAt ? row.lastScannedAt.toISOString() : null,
      totalSweptAmount: row.totalSweptAmount,
      sweepCount: row.sweepCount,
    };
  }
}
