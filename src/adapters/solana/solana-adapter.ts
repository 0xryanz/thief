import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountInstruction,
  createTransferCheckedInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import bs58 from "bs58";

interface SolanaSweepResult {
  txHash: string;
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

export class SolanaAdapter {
  private readonly connections = new Map<string, Connection>();

  getConnection(rpcUrl: string): Connection {
    const cached = this.connections.get(rpcUrl);
    if (cached) {
      return cached;
    }

    const connection = new Connection(rpcUrl, "confirmed");
    this.connections.set(rpcUrl, connection);
    return connection;
  }

  deriveAddressFromPrivateSecret(secret: string): string {
    return this.createKeypairFromSecret(secret).publicKey.toBase58();
  }

  async getNativeBalance(rpcUrl: string, address: string): Promise<bigint> {
    const connection = this.getConnection(rpcUrl);
    const lamports = await connection.getBalance(
      new PublicKey(address),
      "confirmed",
    );
    return BigInt(lamports);
  }

  async getLatestSlot(rpcUrl: string): Promise<number> {
    const connection = this.getConnection(rpcUrl);
    return connection.getSlot("confirmed");
  }

  async getSplTokenBalance(
    rpcUrl: string,
    ownerAddress: string,
    mintAddress: string,
  ): Promise<bigint> {
    const connection = this.getConnection(rpcUrl);
    const owner = new PublicKey(ownerAddress);
    const mint = new PublicKey(mintAddress);
    const ata = getAssociatedTokenAddressSync(mint, owner, false);
    const accountInfo = await connection.getAccountInfo(ata, "confirmed");
    if (!accountInfo) {
      return 0n;
    }

    const tokenAccount = await getAccount(connection, ata, "confirmed");
    return tokenAccount.amount;
  }

  async sweepNative(input: {
    rpcUrl: string;
    secret: string;
    fromAddress: string;
    collectorAddress: string;
    minSweepAmount: bigint;
  }): Promise<
    SolanaSweepResult | { skipped: true; amount: string; reason: string }
  > {
    const keypair = this.createKeypairFromSecret(input.secret);
    const derivedAddress = keypair.publicKey.toBase58();
    if (derivedAddress !== input.fromAddress) {
      throw new Error(
        `SOL private key does not match address ${input.fromAddress}`,
      );
    }

    const connection = this.getConnection(input.rpcUrl);
    const balance = await this.getNativeBalance(
      input.rpcUrl,
      input.fromAddress,
    );
    if (balance < input.minSweepAmount) {
      return {
        skipped: true,
        amount: balance.toString(),
        reason: "below_min_sweep_amount",
      };
    }

    const fee = await this.estimateNativeTransferFee(
      connection,
      keypair.publicKey,
      new PublicKey(input.collectorAddress),
    );
    const netAmount = balance - fee;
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

    const latest = await connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({
      feePayer: keypair.publicKey,
      recentBlockhash: latest.blockhash,
    }).add(
      SystemProgram.transfer({
        fromPubkey: keypair.publicKey,
        toPubkey: new PublicKey(input.collectorAddress),
        lamports: Number(netAmount),
      }),
    );

    const signature = await sendAndConfirmTransaction(
      connection,
      tx,
      [keypair],
      {
        commitment: "confirmed",
        maxRetries: 3,
      },
    );

    return {
      txHash: signature,
      amount: netAmount.toString(),
      fee: fee.toString(),
    };
  }

  async sweepSplToken(input: {
    rpcUrl: string;
    secret: string;
    fromAddress: string;
    collectorAddress: string;
    mintAddress: string;
    decimals: number;
    minSweepAmount: bigint;
  }): Promise<
    SolanaSweepResult | { skipped: true; amount: string; reason: string }
  > {
    const keypair = this.createKeypairFromSecret(input.secret);
    const derivedAddress = keypair.publicKey.toBase58();
    if (derivedAddress !== input.fromAddress) {
      throw new Error(
        `SOL private key does not match address ${input.fromAddress}`,
      );
    }

    const connection = this.getConnection(input.rpcUrl);
    const fromOwner = new PublicKey(input.fromAddress);
    const collector = new PublicKey(input.collectorAddress);
    const mint = new PublicKey(input.mintAddress);

    const fromAta = getAssociatedTokenAddressSync(mint, fromOwner, false);
    const toAta = getAssociatedTokenAddressSync(mint, collector, false);

    const fromAtaInfo = await connection.getAccountInfo(fromAta, "confirmed");
    if (!fromAtaInfo) {
      return {
        skipped: true,
        amount: "0",
        reason: "source_token_account_not_found",
      };
    }

    const sourceTokenAccount = await getAccount(
      connection,
      fromAta,
      "confirmed",
    );
    const balance = sourceTokenAccount.amount;
    if (balance < input.minSweepAmount) {
      return {
        skipped: true,
        amount: balance.toString(),
        reason: "below_min_sweep_amount",
      };
    }

    const instructions = [];
    const toAtaInfo = await connection.getAccountInfo(toAta, "confirmed");
    if (!toAtaInfo) {
      instructions.push(
        createAssociatedTokenAccountInstruction(
          keypair.publicKey,
          toAta,
          collector,
          mint,
        ),
      );
    }

    instructions.push(
      createTransferCheckedInstruction(
        fromAta,
        mint,
        toAta,
        keypair.publicKey,
        balance,
        input.decimals,
      ),
    );

    const latest = await connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({
      feePayer: keypair.publicKey,
      recentBlockhash: latest.blockhash,
    });
    for (const instruction of instructions) {
      tx.add(instruction);
    }

    const signature = await sendAndConfirmTransaction(
      connection,
      tx,
      [keypair],
      {
        commitment: "confirmed",
        maxRetries: 3,
      },
    );

    const fee = await this.estimateNativeTransferFee(
      connection,
      keypair.publicKey,
      collector,
    );
    return {
      txHash: signature,
      amount: balance.toString(),
      fee: fee.toString(),
    };
  }

  createKeypairFromSecret(secret: string): Keypair {
    const normalized = secret.trim();
    if (!normalized) {
      throw new Error("SOL private key is empty");
    }

    const bytes = this.decodeSecretBytes(normalized);
    if (bytes.length === 64) {
      return Keypair.fromSecretKey(bytes);
    }

    if (bytes.length === 32) {
      return Keypair.fromSeed(bytes);
    }

    throw new Error(
      "Unsupported SOL private key format (expected 32/64-byte key)",
    );
  }

  private decodeSecretBytes(secret: string): Uint8Array {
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

    throw new Error("Unsupported SOL private key encoding");
  }

  private async estimateNativeTransferFee(
    connection: Connection,
    from: PublicKey,
    to: PublicKey,
  ): Promise<bigint> {
    const latest = await connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({
      feePayer: from,
      recentBlockhash: latest.blockhash,
    }).add(
      SystemProgram.transfer({
        fromPubkey: from,
        toPubkey: to,
        lamports: 1,
      }),
    );

    const feeResponse = await connection.getFeeForMessage(
      tx.compileMessage(),
      "confirmed",
    );
    const fee = feeResponse.value;
    if (typeof fee === "number") {
      return BigInt(Math.max(5000, fee));
    }

    return 5000n;
  }
}
