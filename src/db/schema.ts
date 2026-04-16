import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

import type {
  ChainType,
  GasPriceStrategy,
  KeyType,
  RiskStatus,
  RpcEndpoint,
  SchedulerMode,
  SchedulerRunStatus,
  SchedulerTriggerType,
  SweepStatus,
  TokenType,
} from "../types/domain.js";

export const chains = pgTable("chains", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  chainType: text("chain_type").$type<ChainType>().notNull(),
  chainId: integer("chain_id"),
  nativeSymbol: text("native_symbol").notNull(),
  nativeDecimals: integer("native_decimals").notNull().default(18),
  rpcEndpoints: jsonb("rpc_endpoints").$type<RpcEndpoint[]>().notNull(),
  explorerUrl: text("explorer_url"),
  confirmations: integer("confirmations").notNull().default(12),
  scanIntervalMs: integer("scan_interval_ms").notNull().default(30000),
  gasStrategy: text("gas_strategy")
    .$type<GasPriceStrategy>()
    .notNull()
    .default("eip1559"),
  collectorAddress: text("collector_address").notNull(),
  minSweepWei: text("min_sweep_wei").notNull().default("0"),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const tokens = pgTable(
  "tokens",
  {
    id: text("id").primaryKey(),
    chainId: text("chain_id")
      .notNull()
      .references(() => chains.id),
    symbol: text("symbol").notNull(),
    name: text("name").notNull(),
    tokenType: text("token_type").$type<TokenType>().notNull(),
    contractAddress: text("contract_address"),
    decimals: integer("decimals").notNull(),
    minSweepAmount: text("min_sweep_amount").notNull().default("0"),
    sweepGasLimit: text("sweep_gas_limit"),
    enabled: boolean("enabled").notNull().default(true),
    priority: integer("priority").notNull().default(10),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    tokenChainContractUnique: unique("tokens_chain_contract_unique").on(
      table.chainId,
      table.contractAddress,
    ),
  }),
);

export const accounts = pgTable("accounts", {
  id: text("id").primaryKey(),
  label: text("label"),
  keyType: text("key_type").$type<KeyType>().notNull(),
  encryptedKey: text("encrypted_key").notNull(),
  keyIv: text("key_iv").notNull(),
  keyTag: text("key_tag").notNull(),
  riskScore: integer("risk_score").notNull().default(100),
  riskStatus: text("risk_status")
    .$type<RiskStatus>()
    .notNull()
    .default("active"),
  failureCount: integer("failure_count").notNull().default(0),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastFailureAt: timestamp("last_failure_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const accountAddresses = pgTable(
  "account_addresses",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    chainId: text("chain_id")
      .notNull()
      .references(() => chains.id),
    address: text("address").notNull(),
    derivationPath: text("derivation_path"),
    scanEnabled: boolean("scan_enabled").notNull().default(true),
    lastScannedAt: timestamp("last_scanned_at", { withTimezone: true }),
    totalSweptAmount: text("total_swept_amount").notNull().default("0"),
    sweepCount: integer("sweep_count").notNull().default(0),
  },
  (table) => ({
    chainAddressUnique: unique("account_addresses_chain_address_unique").on(
      table.chainId,
      table.address,
    ),
    scanIndex: index("idx_account_addresses_scan").on(
      table.chainId,
      table.scanEnabled,
      table.lastScannedAt,
    ),
  }),
);

export const sweepTransactions = pgTable(
  "sweep_transactions",
  {
    id: text("id").primaryKey(),
    accountAddressId: text("account_address_id")
      .notNull()
      .references(() => accountAddresses.id),
    chainId: text("chain_id").notNull(),
    tokenId: text("token_id").notNull(),
    fromAddress: text("from_address").notNull(),
    toAddress: text("to_address").notNull(),
    amount: text("amount").notNull(),
    txHash: text("tx_hash"),
    gasUsed: text("gas_used"),
    gasCost: text("gas_cost"),
    status: text("status").$type<SweepStatus>().notNull().default("pending"),
    failureReason: text("failure_reason"),
    retryCount: integer("retry_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  },
  (table) => ({
    txChainUnique: unique("sweep_transactions_tx_chain_unique").on(
      table.txHash,
      table.chainId,
    ),
    statusIndex: index("idx_sweep_status").on(table.status, table.createdAt),
    accountIndex: index("idx_sweep_account").on(
      table.accountAddressId,
      table.createdAt,
    ),
  }),
);

export const scanRecords = pgTable(
  "scan_records",
  {
    id: text("id").primaryKey(),
    accountAddressId: text("account_address_id")
      .notNull()
      .references(() => accountAddresses.id),
    chainId: text("chain_id").notNull(),
    tokenId: text("token_id").notNull(),
    balance: text("balance").notNull(),
    blockNumber: text("block_number"),
    scannedAt: timestamp("scanned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    lookupIndex: index("idx_scan_records_lookup").on(
      table.accountAddressId,
      table.tokenId,
      table.scannedAt,
    ),
  }),
);

export const riskEvents = pgTable("risk_events", {
  id: text("id").primaryKey(),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id),
  eventType: text("event_type").notNull(),
  scoreDelta: integer("score_delta").notNull(),
  scoreAfter: integer("score_after").notNull(),
  description: text("description"),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const alertChannels = pgTable("alert_channels", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  channelType: text("channel_type").notNull(),
  config: jsonb("config").notNull(),
  minSeverity: text("min_severity").notNull().default("warning"),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const schedulerConfigs = pgTable("scheduler_configs", {
  id: text("id").primaryKey(),
  mode: text("mode").$type<SchedulerMode>().notNull().default("bullmq"),
  enabled: boolean("enabled").notNull().default(false),
  intervalMs: integer("interval_ms").notNull().default(30000),
  autoSweep: boolean("auto_sweep").notNull().default(false),
  startedAt: timestamp("started_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const schedulerRuns = pgTable(
  "scheduler_runs",
  {
    id: text("id").primaryKey(),
    schedulerId: text("scheduler_id").notNull(),
    mode: text("mode").$type<SchedulerMode>().notNull(),
    triggerType: text("trigger_type").$type<SchedulerTriggerType>().notNull(),
    status: text("status").$type<SchedulerRunStatus>().notNull(),
    errorMessage: text("error_message"),
    metrics: jsonb("metrics"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => ({
    schedulerStartedIndex: index("idx_scheduler_runs_scheduler_started").on(
      table.schedulerId,
      table.startedAt,
    ),
  }),
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: text("id").primaryKey(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    actorCreatedIndex: index("idx_audit_logs_actor_created").on(
      table.actor,
      table.createdAt,
    ),
    actionCreatedIndex: index("idx_audit_logs_action_created").on(
      table.action,
      table.createdAt,
    ),
  }),
);
