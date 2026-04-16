import { describe, expect, it, vi } from "vitest";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";

import { SuiAdapter } from "../../src/adapters/sui/sui-adapter.js";

describe("SuiAdapter", () => {
  it("derives Sui address from bech32 private key", () => {
    const keypair = Ed25519Keypair.generate();
    const secret = keypair.getSecretKey();
    const expected = keypair.getPublicKey().toSuiAddress();

    const adapter = new SuiAdapter();
    const address = adapter.deriveAddressFromPrivateSecret(secret);
    expect(address.toLowerCase()).toBe(expected.toLowerCase());
  });

  it("skips sweep when below minimum amount", async () => {
    const keypair = Ed25519Keypair.generate();
    const secret = keypair.getSecretKey();
    const fromAddress = keypair.getPublicKey().toSuiAddress();

    const adapter = new SuiAdapter();
    const client = {
      getBalance: vi.fn().mockResolvedValue({ totalBalance: "1000" }),
      signAndExecuteTransaction: vi.fn(),
    };
    vi.spyOn(adapter, "getClient").mockReturnValue(client as never);

    const result = await adapter.sweepNative({
      rpcUrl: "https://fullnode.mainnet.sui.io:443",
      secret,
      fromAddress,
      collectorAddress:
        "0x0000000000000000000000000000000000000000000000000000000000000001",
      minSweepAmount: 2000n,
    });

    expect("skipped" in result && result.skipped).toBe(true);
    if ("skipped" in result) {
      expect(result.reason).toBe("below_min_sweep_amount");
    }
    expect(client.signAndExecuteTransaction).not.toHaveBeenCalled();
  });

  it("executes native sweep and returns tx hash + fee", async () => {
    const keypair = Ed25519Keypair.generate();
    const secret = keypair.getSecretKey();
    const fromAddress = keypair.getPublicKey().toSuiAddress();

    const adapter = new SuiAdapter();
    const client = {
      getBalance: vi.fn().mockResolvedValue({ totalBalance: "200000000" }),
      signAndExecuteTransaction: vi.fn().mockResolvedValue({
        digest: "0xabc123",
        effects: {
          status: {
            status: "success",
          },
          gasUsed: {
            computationCost: "1000",
            storageCost: "2000",
            storageRebate: "500",
            nonRefundableStorageFee: "100",
          },
        },
      }),
    };
    vi.spyOn(adapter, "getClient").mockReturnValue(client as never);

    const result = await adapter.sweepNative({
      rpcUrl: "https://fullnode.mainnet.sui.io:443",
      secret,
      fromAddress,
      collectorAddress:
        "0x0000000000000000000000000000000000000000000000000000000000000001",
      minSweepAmount: 1n,
      reserveMist: 5000n,
    });

    expect("skipped" in result).toBe(false);
    if (!("skipped" in result)) {
      expect(result.txHash).toBe("0xabc123");
      expect(result.amount).toBe("199995000");
      expect(result.fee).toBe("2600");
    }
    expect(client.signAndExecuteTransaction).toHaveBeenCalledTimes(1);
  });
});
