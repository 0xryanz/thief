import { TronWeb } from "tronweb";

interface TronSweepResult {
  txHash: string;
  amount: string;
  fee: string;
}

interface TronTxInfo {
  fee?: number;
  receipt?: {
    result?: string;
  };
}

interface TronWaitResult {
  confirmed: boolean;
  fee: bigint;
  reason?: string;
}

interface TronTriggerResult {
  Error?: string;
  result?: {
    result?: boolean;
    message?: string;
  };
  transaction?: unknown;
  constant_result?: unknown;
}

const TRC20_BALANCE_OF_SELECTOR = "balanceOf(address)";
const TRC20_TRANSFER_SELECTOR = "transfer(address,uint256)";

function isHexLike(value: string): boolean {
  return /^[0-9a-fA-F]+$/.test(value);
}

export class TronAdapter {
  private readonly clients = new Map<string, TronWeb>();

  getClient(rpcUrl: string): TronWeb {
    const cached = this.clients.get(rpcUrl);
    if (cached) {
      return cached;
    }

    const client = new TronWeb({
      fullHost: rpcUrl,
    });
    this.clients.set(rpcUrl, client);
    return client;
  }

  deriveAddressFromPrivateSecret(secret: string): string {
    const privateKey = this.normalizePrivateKey(secret);
    const client = this.getClient("https://api.trongrid.io");
    const address = client.address.fromPrivateKey(privateKey);
    if (!address) {
      throw new Error("Failed to derive TRON address from private key");
    }

    return address;
  }

  async getLatestBlockNumber(rpcUrl: string): Promise<number> {
    const client = this.getClient(rpcUrl);
    const block = (await client.trx.getCurrentBlock()) as {
      block_header?: { raw_data?: { number?: number } };
    };
    const number = block.block_header?.raw_data?.number;
    if (typeof number !== "number") {
      throw new Error("TRON RPC returned invalid block number");
    }

    return number;
  }

  async getNativeBalance(rpcUrl: string, address: string): Promise<bigint> {
    const client = this.getClient(rpcUrl);
    const normalized = this.normalizeAddress(client, address);
    const balance = await client.trx.getBalance(normalized);
    if (
      typeof balance !== "number" ||
      !Number.isFinite(balance) ||
      balance <= 0
    ) {
      return 0n;
    }

    return BigInt(Math.trunc(balance));
  }

  async getTrc20Balance(
    rpcUrl: string,
    contractAddress: string,
    ownerAddress: string,
  ): Promise<bigint> {
    const client = this.getClient(rpcUrl);
    const contract = this.normalizeAddress(client, contractAddress);
    const owner = this.normalizeAddress(client, ownerAddress);

    const response = (await client.transactionBuilder.triggerConstantContract(
      contract,
      TRC20_BALANCE_OF_SELECTOR,
      {},
      [{ type: "address", value: owner }],
      owner,
    )) as TronTriggerResult;

    const raw = Array.isArray(response.constant_result)
      ? response.constant_result[0]
      : undefined;

    return this.parseUint256Result(raw);
  }

  async sweepNative(input: {
    rpcUrl: string;
    secret: string;
    fromAddress: string;
    collectorAddress: string;
    minSweepAmount: bigint;
    reserveSun?: bigint;
    waitTimeoutMs?: number;
  }): Promise<
    TronSweepResult | { skipped: true; amount: string; reason: string }
  > {
    const client = this.getClient(input.rpcUrl);
    const privateKey = this.normalizePrivateKey(input.secret);
    const derivedAddress = client.address.fromPrivateKey(privateKey);
    if (!derivedAddress) {
      throw new Error("Failed to derive TRON address from private key");
    }
    const from = this.normalizeAddress(client, input.fromAddress);
    const collector = this.normalizeAddress(client, input.collectorAddress);
    const derived = this.normalizeAddress(client, derivedAddress);

    if (from !== derived) {
      throw new Error(
        `TRON private key does not match address ${input.fromAddress}`,
      );
    }

    const balance = await this.getNativeBalance(input.rpcUrl, from);
    if (balance < input.minSweepAmount) {
      return {
        skipped: true,
        amount: balance.toString(),
        reason: "below_min_sweep_amount",
      };
    }

    const reserveSun = input.reserveSun ?? 1_000_000n;
    const netAmount = balance - reserveSun;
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

    const unsigned = await client.transactionBuilder.sendTrx(
      collector,
      this.toSafeNumber(netAmount),
      from,
    );
    const signed = await client.trx.sign(unsigned, privateKey);
    const broadcast = await client.trx.sendRawTransaction(signed);
    if (!broadcast.result) {
      const message =
        this.decodeHexMessage(broadcast.message) ?? broadcast.code;
      throw new Error(`TRON broadcast failed: ${message ?? "unknown_error"}`);
    }

    const txHash = String(
      broadcast.txid ?? signed.txID ?? unsigned.txID ?? "",
    ).trim();
    if (!txHash) {
      throw new Error("TRON broadcast succeeded but txid is missing");
    }

    const waitResult = await this.waitForConfirmation(
      client,
      txHash,
      input.waitTimeoutMs ?? 90_000,
    );
    if (!waitResult.confirmed) {
      return {
        skipped: true,
        amount: netAmount.toString(),
        reason: waitResult.reason ?? "tron_confirmation_timeout",
      };
    }

    return {
      txHash,
      amount: netAmount.toString(),
      fee: waitResult.fee.toString(),
    };
  }

  async sweepTrc20(input: {
    rpcUrl: string;
    secret: string;
    fromAddress: string;
    collectorAddress: string;
    contractAddress: string;
    minSweepAmount: bigint;
    feeLimitSun?: bigint;
    waitTimeoutMs?: number;
  }): Promise<
    TronSweepResult | { skipped: true; amount: string; reason: string }
  > {
    const client = this.getClient(input.rpcUrl);
    const privateKey = this.normalizePrivateKey(input.secret);
    const derivedAddress = client.address.fromPrivateKey(privateKey);
    if (!derivedAddress) {
      throw new Error("Failed to derive TRON address from private key");
    }

    const from = this.normalizeAddress(client, input.fromAddress);
    const collector = this.normalizeAddress(client, input.collectorAddress);
    const contract = this.normalizeAddress(client, input.contractAddress);
    const derived = this.normalizeAddress(client, derivedAddress);

    if (from !== derived) {
      throw new Error(
        `TRON private key does not match address ${input.fromAddress}`,
      );
    }

    const balance = await this.getTrc20Balance(input.rpcUrl, contract, from);
    if (balance < input.minSweepAmount) {
      return {
        skipped: true,
        amount: balance.toString(),
        reason: "below_min_sweep_amount",
      };
    }

    const trigger = (await client.transactionBuilder.triggerSmartContract(
      contract,
      TRC20_TRANSFER_SELECTOR,
      {
        feeLimit: this.toSafeNumber(input.feeLimitSun ?? 30_000_000n),
      },
      [
        { type: "address", value: collector },
        { type: "uint256", value: balance.toString() },
      ],
      from,
    )) as TronTriggerResult;

    if (!trigger.result?.result || !trigger.transaction) {
      const message = this.extractContractErrorMessage(trigger);
      throw new Error(`TRON contract trigger failed: ${message}`);
    }

    const signed = (await client.trx.sign(
      trigger.transaction as never,
      privateKey,
    )) as { txID?: string };
    const broadcast = await client.trx.sendRawTransaction(signed as never);
    if (!broadcast.result) {
      const message =
        this.decodeHexMessage(broadcast.message) ?? broadcast.code;
      throw new Error(`TRON broadcast failed: ${message ?? "unknown_error"}`);
    }

    const txHash = String(
      broadcast.txid ??
        signed.txID ??
        this.extractTxId(trigger.transaction) ??
        "",
    ).trim();
    if (!txHash) {
      throw new Error("TRON broadcast succeeded but txid is missing");
    }

    const waitResult = await this.waitForConfirmation(
      client,
      txHash,
      input.waitTimeoutMs ?? 90_000,
    );
    if (!waitResult.confirmed) {
      return {
        skipped: true,
        amount: balance.toString(),
        reason: waitResult.reason ?? "tron_confirmation_timeout",
      };
    }

    return {
      txHash,
      amount: balance.toString(),
      fee: waitResult.fee.toString(),
    };
  }

  private async waitForConfirmation(
    client: TronWeb,
    txHash: string,
    timeoutMs: number,
  ): Promise<TronWaitResult> {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      const info = await this.getTxInfo(client, txHash);
      if (info) {
        const status = info.receipt?.result;
        if (typeof status === "string" && status !== "SUCCESS") {
          return {
            confirmed: false,
            fee: BigInt(Math.max(0, info.fee ?? 0)),
            reason: `tron_receipt_${status.toLowerCase()}`,
          };
        }

        if (status === "SUCCESS") {
          return {
            confirmed: true,
            fee: BigInt(Math.max(0, info.fee ?? 0)),
          };
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    return {
      confirmed: false,
      fee: 0n,
      reason: "tron_confirmation_timeout",
    };
  }

  private async getTxInfo(
    client: TronWeb,
    txHash: string,
  ): Promise<TronTxInfo | null> {
    try {
      const payload = (await client.trx.getTransactionInfo(
        txHash,
      )) as TronTxInfo;
      if (Object.keys(payload).length === 0) {
        return null;
      }

      return payload;
    } catch {
      return null;
    }
  }

  private normalizePrivateKey(secret: string): string {
    const trimmed = secret.trim();
    if (!trimmed) {
      throw new Error("TRON private key is empty");
    }

    if (trimmed.startsWith("0x")) {
      if (trimmed.length !== 66 || !isHexLike(trimmed.slice(2))) {
        throw new Error("Invalid TRON private key hex");
      }
      return trimmed.slice(2);
    }

    if (trimmed.length !== 64 || !isHexLike(trimmed)) {
      throw new Error("Invalid TRON private key hex");
    }

    return trimmed;
  }

  private normalizeAddress(client: TronWeb, address: string): string {
    const trimmed = address.trim();
    if (!trimmed) {
      throw new Error("TRON address is empty");
    }

    if (trimmed.startsWith("T")) {
      if (!client.isAddress(trimmed)) {
        throw new Error(`Invalid TRON address: ${address}`);
      }
      return trimmed;
    }

    const normalized = trimmed.startsWith("0x") ? trimmed.slice(2) : trimmed;
    let hex = normalized.toUpperCase();
    if (hex.length === 40) {
      hex = `41${hex}`;
    }

    if (hex.length !== 42 || !hex.startsWith("41") || !isHexLike(hex)) {
      throw new Error(`Invalid TRON address: ${address}`);
    }

    const base58 = client.address.fromHex(hex);
    if (!base58 || !client.isAddress(base58)) {
      throw new Error(`Invalid TRON address: ${address}`);
    }

    return base58;
  }

  private decodeHexMessage(message: string | undefined): string | undefined {
    if (!message) {
      return undefined;
    }

    const normalized = message.startsWith("0x") ? message.slice(2) : message;
    if (!isHexLike(normalized)) {
      return undefined;
    }

    try {
      return Buffer.from(normalized, "hex").toString("utf8");
    } catch {
      return undefined;
    }
  }

  private parseUint256Result(value: unknown): bigint {
    if (typeof value !== "string") {
      return 0n;
    }

    const normalized = value.startsWith("0x") ? value.slice(2) : value;
    if (!normalized || !isHexLike(normalized)) {
      return 0n;
    }

    try {
      return BigInt(`0x${normalized}`);
    } catch {
      return 0n;
    }
  }

  private extractContractErrorMessage(payload: TronTriggerResult): string {
    const decoded = this.decodeHexMessage(payload.result?.message);
    if (decoded && decoded.trim()) {
      return decoded.trim();
    }

    if (payload.Error && payload.Error.trim()) {
      return payload.Error.trim();
    }

    return "unknown_error";
  }

  private extractTxId(payload: unknown): string | undefined {
    if (!payload || typeof payload !== "object") {
      return undefined;
    }

    const txId = (payload as { txID?: unknown }).txID;
    if (typeof txId !== "string" || !txId.trim()) {
      return undefined;
    }

    return txId;
  }

  private toSafeNumber(value: bigint): number {
    const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
    if (value > maxSafe) {
      throw new Error("TRON amount exceeds Number.MAX_SAFE_INTEGER");
    }

    return Number(value);
  }
}
