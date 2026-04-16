export type ChainType = "evm" | "utxo" | "solana" | "ton" | "sui" | "tron";

export type GasPriceStrategy = "fixed" | "legacy" | "eip1559";

export type TokenType = "native" | "erc20" | "bep20" | "spl" | "trc20";

export type KeyType = "private_key" | "mnemonic" | "wif";

export type RiskStatus = "active" | "degraded" | "suspended" | "blacklisted";

export type SweepStatus =
  | "pending"
  | "broadcasted"
  | "confirmed"
  | "failed"
  | "gas_insufficient"
  | "skipped";

export type SchedulerMode = "bullmq";

export type SchedulerRunStatus = "running" | "success" | "failed";

export type SchedulerTriggerType = "manual" | "scheduled";

export interface RpcEndpoint {
  url: string;
  weight: number;
  maxRequestsPerSecond: number;
  isHealthy: boolean;
  lastCheckedAt: string;
}

export interface ChainRecord {
  id: string;
  name: string;
  chainType: ChainType;
  chainId: number | null;
  nativeSymbol: string;
  nativeDecimals: number;
  rpcEndpoints: RpcEndpoint[];
  explorerUrl: string | null;
  confirmations: number;
  scanIntervalMs: number;
  gasStrategy: GasPriceStrategy;
  collectorAddress: string;
  minSweepWei: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TokenRecord {
  id: string;
  chainId: string;
  symbol: string;
  name: string;
  tokenType: TokenType;
  contractAddress: string | null;
  decimals: number;
  minSweepAmount: string;
  sweepGasLimit: string | null;
  enabled: boolean;
  priority: number;
  createdAt: string;
  updatedAt: string;
}
