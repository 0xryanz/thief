import {
  keyPairFromSecretKey,
  keyPairFromSeed,
  mnemonicToWalletKey,
} from "@ton/crypto";
import {
  Address,
  internal,
  SendMode,
  TonClient,
  WalletContractV4,
} from "@ton/ton";
import bs58 from "bs58";

interface TonSweepResult {
  txHash?: string;
  amount: string;
  fee: string;
}

function isHexLike(value: string): boolean {
  const normalized = value.startsWith("0x") ? value.slice(2) : value;
  return (
    normalized.length > 0 &&
    normalized.length % 2 === 0 &&
    /^[0-9a-fA-F]+$/.test(normalized)
  );
}

function isBase64Like(value: string): boolean {
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value) && value.length % 4 === 0;
}

export class TonAdapter {
  private readonly clients = new Map<string, TonClient>();

  getClient(rpcUrl: string): TonClient {
    const cached = this.clients.get(rpcUrl);
    if (cached) {
      return cached;
    }

    const client = new TonClient({ endpoint: rpcUrl });
    this.clients.set(rpcUrl, client);
    return client;
  }

  deriveAddressFromPrivateSecret(secret: string): string {
    const pair = this.keyPairFromPrivateSecret(secret);
    const wallet = WalletContractV4.create({
      workchain: 0,
      publicKey: pair.publicKey,
    });
    return wallet.address.toString();
  }

  async getNativeBalance(rpcUrl: string, address: string): Promise<bigint> {
    const client = this.getClient(rpcUrl);
    return client.getBalance(Address.parse(address));
  }

  async getMasterchainSeqno(rpcUrl: string): Promise<number> {
    const client = this.getClient(rpcUrl);
    const info = (await client.getMasterchainInfo()) as {
      last?: { seqno?: number };
      latestSeqno?: number;
    };
    return info.last?.seqno ?? info.latestSeqno ?? 0;
  }

  async sweepNative(input: {
    rpcUrl: string;
    keyType: "private_key" | "mnemonic";
    secret: string;
    fromAddress: string;
    collectorAddress: string;
    minSweepAmount: bigint;
    reserveNano?: bigint;
    waitTimeoutMs?: number;
  }): Promise<
    TonSweepResult | { skipped: true; amount: string; reason: string }
  > {
    const pair =
      input.keyType === "mnemonic"
        ? await this.keyPairFromMnemonic(input.secret)
        : this.keyPairFromPrivateSecret(input.secret);

    const wallet = WalletContractV4.create({
      workchain: 0,
      publicKey: pair.publicKey,
    });
    const walletAddress = wallet.address;

    const fromRaw = Address.parse(input.fromAddress).toRawString();
    if (walletAddress.toRawString() !== fromRaw) {
      throw new Error(`TON key does not match address ${input.fromAddress}`);
    }

    const client = this.getClient(input.rpcUrl);
    const opened = client.open(wallet);
    const balance = await client.getBalance(walletAddress);
    if (balance < input.minSweepAmount) {
      return {
        skipped: true,
        amount: balance.toString(),
        reason: "below_min_sweep_amount",
      };
    }

    const reserve = input.reserveNano ?? 50_000_000n;
    const netAmount = balance - reserve;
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

    const seqno = await opened.getSeqno();
    await opened.sendTransfer({
      seqno,
      secretKey: pair.secretKey,
      sendMode: SendMode.PAY_GAS_SEPARATELY + SendMode.IGNORE_ERRORS,
      messages: [
        internal({
          to: input.collectorAddress,
          value: netAmount,
          bounce: false,
        }),
      ],
    });

    const confirmed = await this.waitSeqnoIncrease(
      opened,
      seqno,
      input.waitTimeoutMs ?? 60_000,
    );
    if (!confirmed) {
      return {
        skipped: true,
        amount: netAmount.toString(),
        reason: "ton_confirmation_timeout",
      };
    }

    const txHash = await this.tryGetLatestTxHash(client, walletAddress);
    const remaining = await client.getBalance(walletAddress);
    const fee = balance - remaining - netAmount;

    const payload: TonSweepResult = {
      amount: netAmount.toString(),
      fee: fee > 0n ? fee.toString() : "0",
    };
    if (txHash !== undefined) {
      payload.txHash = txHash;
    }

    return payload;
  }

  private async keyPairFromMnemonic(
    secret: string,
  ): Promise<{ publicKey: Buffer; secretKey: Buffer }> {
    const words = secret
      .trim()
      .split(/\s+/)
      .map((word) => word.trim())
      .filter(Boolean);

    if (words.length < 12) {
      throw new Error("Invalid TON mnemonic");
    }

    return mnemonicToWalletKey(words);
  }

  private keyPairFromPrivateSecret(secret: string): {
    publicKey: Buffer;
    secretKey: Buffer;
  } {
    const bytes = this.decodeSecretBytes(secret.trim());
    if (bytes.length === 64) {
      return keyPairFromSecretKey(Buffer.from(bytes));
    }

    if (bytes.length === 32) {
      return keyPairFromSeed(Buffer.from(bytes));
    }

    throw new Error(
      "Unsupported TON private key format (expected 32/64-byte key)",
    );
  }

  private decodeSecretBytes(secret: string): Uint8Array {
    if (!secret) {
      throw new Error("TON private key is empty");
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
        throw new Error("Invalid JSON private key array bytes");
      }

      return Uint8Array.from(numbers);
    }

    if (isHexLike(secret)) {
      const normalized = secret.startsWith("0x") ? secret.slice(2) : secret;
      return Uint8Array.from(Buffer.from(normalized, "hex"));
    }

    try {
      const decoded = bs58.decode(secret);
      if (decoded.length > 0) {
        return decoded;
      }
    } catch {
      // noop
    }

    if (isBase64Like(secret)) {
      const bytes = Buffer.from(secret, "base64");
      if (bytes.length > 0) {
        return Uint8Array.from(bytes);
      }
    }

    throw new Error("Unsupported TON private key encoding");
  }

  private async waitSeqnoIncrease(
    wallet: { getSeqno: () => Promise<number> },
    currentSeqno: number,
    timeoutMs: number,
  ): Promise<boolean> {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      const next = await wallet.getSeqno();
      if (next > currentSeqno) {
        return true;
      }

      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    return false;
  }

  private async tryGetLatestTxHash(
    client: TonClient,
    address: Address,
  ): Promise<string | undefined> {
    try {
      const txs = (await client.getTransactions(address, {
        limit: 1,
      })) as unknown as Array<{
        hash?: string | Buffer;
      }>;

      const first = txs[0];
      if (!first?.hash) {
        return undefined;
      }

      if (Buffer.isBuffer(first.hash)) {
        return first.hash.toString("hex");
      }

      return String(first.hash);
    } catch {
      return undefined;
    }
  }
}
