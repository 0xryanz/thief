import { z } from "zod";

export const PaginationSchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(200).optional(),
});

export const TokenListQuerySchema = PaginationSchema.extend({
  chainId: z.string().optional(),
});

export const ChainBodySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  chainType: z.enum(["evm", "utxo", "solana", "ton", "sui", "tron"]),
  chainId: z.number().int().positive().optional(),
  nativeSymbol: z.string().min(1),
  nativeDecimals: z.number().int().positive().optional(),
  rpcEndpoints: z.array(z.object({ url: z.string().url() })).min(1),
  explorerUrl: z.string().url().optional(),
  confirmations: z.number().int().positive().optional(),
  scanIntervalMs: z.number().int().positive().optional(),
  gasStrategy: z.enum(["fixed", "legacy", "eip1559"]).optional(),
  collectorAddress: z.string().min(1),
  minSweepWei: z.string().min(1).optional(),
  enabled: z.boolean().optional(),
});

export const ChainPatchSchema = z.object({
  name: z.string().min(1).optional(),
  chainType: z
    .enum(["evm", "utxo", "solana", "ton", "sui", "tron"])
    .optional(),
  chainId: z.number().int().positive().nullable().optional(),
  nativeSymbol: z.string().min(1).optional(),
  nativeDecimals: z.number().int().positive().optional(),
  rpcEndpoints: z
    .array(z.object({ url: z.string().url() }))
    .min(1)
    .optional(),
  explorerUrl: z.string().url().nullable().optional(),
  confirmations: z.number().int().positive().optional(),
  scanIntervalMs: z.number().int().positive().optional(),
  gasStrategy: z.enum(["fixed", "legacy", "eip1559"]).optional(),
  collectorAddress: z.string().min(1).optional(),
  minSweepWei: z.string().min(1).optional(),
  enabled: z.boolean().optional(),
});

export const TokenBodySchema = z.object({
  id: z.string().min(1).optional(),
  chainId: z.string().min(1),
  symbol: z.string().min(1),
  name: z.string().min(1),
  tokenType: z.enum(["native", "erc20", "bep20", "spl", "trc20"]),
  contractAddress: z.string().min(1).optional(),
  decimals: z.number().int().nonnegative(),
  minSweepAmount: z.string().min(1).optional(),
  sweepGasLimit: z.string().min(1).optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().optional(),
});

export const TokenPatchSchema = z.object({
  symbol: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  tokenType: z
    .enum(["native", "erc20", "bep20", "spl", "trc20"])
    .optional(),
  contractAddress: z.string().min(1).nullable().optional(),
  decimals: z.number().int().nonnegative().optional(),
  minSweepAmount: z.string().min(1).optional(),
  sweepGasLimit: z.string().min(1).nullable().optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().optional(),
});

export const AccountBodySchema = z.object({
  keyType: z.enum(["private_key", "mnemonic", "wif"]),
  secret: z.string().min(1),
  label: z.string().optional(),
  derivationPath: z.string().optional(),
  chainIds: z.array(z.string().min(1)).optional(),
  maxAddressCount: z.number().int().positive().max(100).optional(),
  gapLimit: z.number().int().positive().max(100).optional(),
});

export const IdPathSchema = z.object({
  id: z.string().min(1),
});

export const SweepTriggerSchema = z.object({
  accountAddressId: z.string().uuid().or(z.string().min(1)),
  tokenId: z.string().min(1),
});

export const AuthTokenSchema = z.object({
  subject: z.string().min(1),
  role: z.enum(["admin", "operator", "read"]),
  expiresIn: z.string().optional(),
});

export const AlertChannelCreateSchema = z.object({
  name: z.string().min(1),
  channelType: z.enum(["webhook", "telegram", "email", "slack"]),
  config: z.record(z.string(), z.unknown()),
  minSeverity: z.enum(["info", "warning", "critical"]).optional(),
  enabled: z.boolean().optional(),
});

export const AlertChannelPatchSchema = z.object({
  name: z.string().min(1).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  minSeverity: z.enum(["info", "warning", "critical"]).optional(),
  enabled: z.boolean().optional(),
});

export const AlertTestSchema = z.object({
  channelId: z.string().min(1),
  payload: z.record(z.string(), z.unknown()).optional(),
});

export const AuditQuerySchema = z.object({
  actor: z.string().optional(),
  action: z.string().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(200).optional(),
});
