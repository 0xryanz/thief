import { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { fromBase58, fromBase64, fromHex } from "@mysten/sui/utils";

interface SuiSweepResult {
  txHash: string;
  amount: string;
  fee: string;
}

function isHexLike(value: string): boolean {
  const normalized = value.startsWith("0x") ? value.slice(2) : value;
  return normalized.length > 0 && /^[0-9a-fA-F]+$/.test(normalized);
}

function isBase64Like(value: string): boolean {
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value) && value.length % 4 === 0;
}

export class SuiAdapter {
  private readonly clients = new Map<string, SuiJsonRpcClient>();

  getClient(rpcUrl: string): SuiJsonRpcClient {
    const cached = this.clients.get(rpcUrl);
    if (cached) {
      return cached;
    }

    const client = new SuiJsonRpcClient({
      url: rpcUrl,
      network: this.resolveNetwork(rpcUrl),
    });
    this.clients.set(rpcUrl, client);
    return client;
  }

  deriveAddressFromPrivateSecret(secret: string): string {
    const keypair = this.createKeypair(secret);
    return keypair.getPublicKey().toSuiAddress();
  }

  async getNativeBalance(rpcUrl: string, address: string): Promise<bigint> {
    const client = this.getClient(rpcUrl);
    const balance = await client.getBalance({ owner: address });
    return BigInt(balance.totalBalance ?? "0");
  }

  async getLatestCheckpointSequenceNumber(rpcUrl: string): Promise<number> {
    const client = this.getClient(rpcUrl);
    const value = await client.getLatestCheckpointSequenceNumber();
    return Number(value);
  }

  async sweepNative(input: {
    rpcUrl: string;
    secret: string;
    fromAddress: string;
    collectorAddress: string;
    minSweepAmount: bigint;
    reserveMist?: bigint;
  }): Promise<SuiSweepResult | { skipped: true; amount: string; reason: string }> {
    const keypair = this.createKeypair(input.secret);
    const fromAddress = this.normalizeAddress(input.fromAddress);
    const collectorAddress = this.normalizeAddress(input.collectorAddress);
    const derivedAddress = this.normalizeAddress(
      keypair.getPublicKey().toSuiAddress(),
    );

    if (fromAddress !== derivedAddress) {
      throw new Error(`Sui private key does not match address ${input.fromAddress}`);
    }

    const client = this.getClient(input.rpcUrl);
    const balance = await this.getNativeBalance(input.rpcUrl, fromAddress);
    if (balance < input.minSweepAmount) {
      return {
        skipped: true,
        amount: balance.toString(),
        reason: "below_min_sweep_amount",
      };
    }

    const reserveMist = input.reserveMist ?? 5_000_000n;
    const netAmount = balance - reserveMist;
    if (netAmount <= 0n) {
      return {
        skipped: true,
        amount: "0",
        reason: "insufficient_balance_for_fee",
      };
    }

    if (netAmount < input.minSweepAmount) {
      return {
        skipped: true,
        amount: netAmount.toString(),
        reason: "below_min_sweep_amount",
      };
    }

    const tx = new Transaction();
    tx.setSender(fromAddress);
    tx.setGasBudget(reserveMist);
    const [coin] = tx.splitCoins(tx.gas, [netAmount]);
    tx.transferObjects([coin], collectorAddress);

    const result = await client.signAndExecuteTransaction({
      transaction: tx,
      signer: keypair,
      options: {
        showEffects: true,
      },
      requestType: "WaitForLocalExecution",
    });

    const status = result.effects?.status?.status;
    if (status !== "success") {
      throw new Error(
        result.effects?.status?.error ?? "Sui transaction execution failed",
      );
    }

    const gasUsed = result.effects?.gasUsed;
    const computationCost = BigInt(gasUsed?.computationCost ?? "0");
    const storageCost = BigInt(gasUsed?.storageCost ?? "0");
    const storageRebate = BigInt(gasUsed?.storageRebate ?? "0");
    const nonRefundable = BigInt(gasUsed?.nonRefundableStorageFee ?? "0");
    const fee =
      computationCost + storageCost + nonRefundable > storageRebate
        ? computationCost + storageCost + nonRefundable - storageRebate
        : 0n;

    return {
      txHash: result.digest,
      amount: netAmount.toString(),
      fee: fee.toString(),
    };
  }

  createKeypair(secret: string): Ed25519Keypair {
    if (secret.startsWith("suiprivkey")) {
      return Ed25519Keypair.fromSecretKey(secret);
    }

    const bytes = this.decodeSecretBytes(secret.trim());
    if (bytes.length === 64) {
      return Ed25519Keypair.fromSecretKey(bytes.slice(0, 32));
    }

    if (bytes.length === 33) {
      return Ed25519Keypair.fromSecretKey(bytes.slice(1));
    }

    if (bytes.length === 32) {
      return Ed25519Keypair.fromSecretKey(bytes);
    }

    throw new Error(
      "Unsupported Sui private key format (expected 32-byte secret key)",
    );
  }

  private decodeSecretBytes(secret: string): Uint8Array {
    if (!secret) {
      throw new Error("Sui private key is empty");
    }

    if (secret.startsWith("[")) {
      const parsed = JSON.parse(secret) as unknown;
      if (!Array.isArray(parsed)) {
        throw new Error("Invalid JSON private key array");
      }

      const numbers = parsed.map((item) => Number(item));
      if (
        numbers.some(
          (value) => !Number.isInteger(value) || value < 0 || value > 255,
        )
      ) {
        throw new Error("Invalid JSON private key bytes");
      }

      return Uint8Array.from(numbers);
    }

    if (isHexLike(secret)) {
      return fromHex(secret);
    }

    try {
      const base58 = fromBase58(secret);
      if (base58.length > 0) {
        return base58;
      }
    } catch {
      // no-op
    }

    if (isBase64Like(secret)) {
      try {
        const base64 = fromBase64(secret);
        if (base64.length > 0) {
          return base64;
        }
      } catch {
        // no-op
      }
    }

    throw new Error("Unsupported Sui private key encoding");
  }

  private resolveNetwork(
    rpcUrl: string,
  ): "mainnet" | "testnet" | "devnet" | "localnet" {
    const normalized = rpcUrl.toLowerCase();
    if (normalized.includes("localhost") || normalized.includes("127.0.0.1")) {
      return "localnet";
    }

    if (normalized.includes("devnet")) {
      return "devnet";
    }

    if (normalized.includes("testnet")) {
      return "testnet";
    }

    return "mainnet";
  }

  private normalizeAddress(address: string): string {
    const trimmed = address.trim().toLowerCase();
    if (trimmed.startsWith("0x")) {
      return trimmed;
    }

    return `0x${trimmed}`;
  }
}
