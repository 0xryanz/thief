import { count, desc, eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import {
  accountAddresses,
  accounts,
  chains,
  scanRecords,
  sweepTransactions,
  tokens,
} from "../../db/schema.js";

export interface SystemStatus {
  chains: {
    total: number;
    enabled: number;
  };
  tokens: {
    total: number;
    enabled: number;
  };
  accounts: {
    total: number;
    addresses: number;
  };
  latestScanAt: string | null;
  latestSweepAt: string | null;
}

export class SystemStatusService {
  async getStatus(): Promise<SystemStatus> {
    const [chainTotal] = await db.select({ value: count() }).from(chains);
    const [chainEnabled] = await db
      .select({ value: count() })
      .from(chains)
      .where(eq(chains.enabled, true));

    const [tokenTotal] = await db.select({ value: count() }).from(tokens);
    const [tokenEnabled] = await db
      .select({ value: count() })
      .from(tokens)
      .where(eq(tokens.enabled, true));

    const [accountTotal] = await db.select({ value: count() }).from(accounts);
    const [addressTotal] = await db
      .select({ value: count() })
      .from(accountAddresses);

    const latestScan = await db
      .select({ scannedAt: scanRecords.scannedAt })
      .from(scanRecords)
      .orderBy(desc(scanRecords.scannedAt))
      .limit(1);

    const latestSweep = await db
      .select({ createdAt: sweepTransactions.createdAt })
      .from(sweepTransactions)
      .orderBy(desc(sweepTransactions.createdAt))
      .limit(1);

    return {
      chains: {
        total: chainTotal?.value ?? 0,
        enabled: chainEnabled?.value ?? 0,
      },
      tokens: {
        total: tokenTotal?.value ?? 0,
        enabled: tokenEnabled?.value ?? 0,
      },
      accounts: {
        total: accountTotal?.value ?? 0,
        addresses: addressTotal?.value ?? 0,
      },
      latestScanAt: latestScan[0]?.scannedAt?.toISOString() ?? null,
      latestSweepAt: latestSweep[0]?.createdAt?.toISOString() ?? null,
    };
  }
}
