export interface UtxoRecord {
  txid: string;
  vout: number;
  value: number;
}

interface AddressStatsPayload {
  chain_stats?: {
    funded_txo_sum?: number;
    spent_txo_sum?: number;
  };
  mempool_stats?: {
    funded_txo_sum?: number;
    spent_txo_sum?: number;
  };
}

export class UtxoAdapter {
  async getLatestBlockHeight(baseUrl: string): Promise<number> {
    const response = await fetch(
      `${this.normalizeBaseUrl(baseUrl)}/blocks/tip/height`,
    );
    if (!response.ok) {
      throw new Error(`UTXO height query failed: ${response.status}`);
    }

    const text = (await response.text()).trim();
    const value = Number(text);
    if (!Number.isFinite(value)) {
      throw new Error("UTXO height query returned invalid value");
    }

    return value;
  }

  async getAddressBalance(baseUrl: string, address: string): Promise<bigint> {
    const response = await fetch(
      `${this.normalizeBaseUrl(baseUrl)}/address/${address}`,
    );
    if (!response.ok) {
      throw new Error(`UTXO balance query failed: ${response.status}`);
    }

    const payload = (await response.json()) as AddressStatsPayload;
    const chainFunded = payload.chain_stats?.funded_txo_sum ?? 0;
    const chainSpent = payload.chain_stats?.spent_txo_sum ?? 0;
    const memFunded = payload.mempool_stats?.funded_txo_sum ?? 0;
    const memSpent = payload.mempool_stats?.spent_txo_sum ?? 0;
    return BigInt(chainFunded + memFunded - chainSpent - memSpent);
  }

  async listUtxos(baseUrl: string, address: string): Promise<UtxoRecord[]> {
    const response = await fetch(
      `${this.normalizeBaseUrl(baseUrl)}/address/${address}/utxo`,
    );
    if (!response.ok) {
      throw new Error(`UTXO list query failed: ${response.status}`);
    }

    const payload = (await response.json()) as Array<{
      txid?: string;
      vout?: number;
      value?: number;
    }>;
    return payload
      .filter(
        (item) =>
          typeof item.txid === "string" &&
          typeof item.vout === "number" &&
          typeof item.value === "number",
      )
      .map((item) => ({
        txid: item.txid as string,
        vout: item.vout as number,
        value: item.value as number,
      }));
  }

  async getFeeRate(baseUrl: string): Promise<number> {
    const response = await fetch(
      `${this.normalizeBaseUrl(baseUrl)}/fee-estimates`,
    );
    if (!response.ok) {
      return 10;
    }

    const payload = (await response.json()) as Record<string, number>;
    const fast = payload["1"];
    if (typeof fast === "number" && Number.isFinite(fast) && fast > 0) {
      return fast;
    }
    return 10;
  }

  async getTxHex(baseUrl: string, txid: string): Promise<string> {
    const response = await fetch(
      `${this.normalizeBaseUrl(baseUrl)}/tx/${txid}/hex`,
    );
    if (!response.ok) {
      throw new Error(`UTXO tx hex query failed: ${response.status}`);
    }

    return (await response.text()).trim();
  }

  async broadcastTx(baseUrl: string, txHex: string): Promise<string> {
    const response = await fetch(`${this.normalizeBaseUrl(baseUrl)}/tx`, {
      method: "POST",
      headers: {
        "content-type": "text/plain",
      },
      body: txHex,
    });

    if (!response.ok) {
      const message = await response.text();
      throw new Error(`UTXO broadcast failed: ${response.status} ${message}`);
    }

    return (await response.text()).trim();
  }

  async isTxConfirmed(baseUrl: string, txid: string): Promise<boolean> {
    const response = await fetch(
      `${this.normalizeBaseUrl(baseUrl)}/tx/${txid}/status`,
    );
    if (!response.ok) {
      return false;
    }

    const payload = (await response.json()) as { confirmed?: boolean };
    return payload.confirmed === true;
  }

  private normalizeBaseUrl(baseUrl: string): string {
    return baseUrl.replace(/\/$/, "");
  }
}
