type JsonSchema = Record<string, unknown>;

export const ApiErrorSchema: JsonSchema = {
  type: "object",
  properties: {
    error: {
      type: "object",
      properties: {
        code: { type: "string" },
        message: { type: "string" },
      },
      required: ["code", "message"],
    },
  },
  required: ["error"],
};

export const DeletedSchema: JsonSchema = {
  type: "object",
  properties: {
    data: {
      type: "object",
      properties: {
        deleted: { type: "boolean" },
      },
      required: ["deleted"],
    },
  },
  required: ["data"],
};

export function okDataSchema(data: JsonSchema): JsonSchema {
  return {
    type: "object",
    properties: {
      data,
    },
    required: ["data"],
  };
}

export function pagedListSchema(item: JsonSchema): JsonSchema {
  return {
    type: "object",
    properties: {
      data: {
        type: "array",
        items: item,
      },
      page: { type: "integer" },
      pageSize: { type: "integer" },
      total: { type: "integer" },
    },
    required: ["data", "page", "pageSize", "total"],
  };
}

export const PaginationQuerySchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    page: { type: "integer", minimum: 1 },
    pageSize: { type: "integer", minimum: 1, maximum: 200 },
  },
};

export const IdPathSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string", minLength: 1 },
  },
  required: ["id"],
};

export const ConfirmHeaderSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    "x-confirm-action": {
      type: "string",
      description: "Confirmation token for destructive actions",
    },
  },
  required: ["x-confirm-action"],
};

export const RpcEndpointSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    url: { type: "string" },
    weight: { type: "integer" },
    maxRequestsPerSecond: { type: "integer" },
    isHealthy: { type: "boolean" },
    lastCheckedAt: { type: "string", format: "date-time" },
  },
  required: [
    "url",
    "weight",
    "maxRequestsPerSecond",
    "isHealthy",
    "lastCheckedAt",
  ],
};

export const ChainSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    chainType: { type: "string" },
    chainId: { anyOf: [{ type: "integer" }, { type: "null" }] },
    nativeSymbol: { type: "string" },
    nativeDecimals: { type: "integer" },
    rpcEndpoints: {
      type: "array",
      items: RpcEndpointSchemaDoc,
    },
    explorerUrl: { anyOf: [{ type: "string" }, { type: "null" }] },
    confirmations: { type: "integer" },
    scanIntervalMs: { type: "integer" },
    gasStrategy: { type: "string" },
    collectorAddress: { type: "string" },
    minSweepWei: { type: "string" },
    enabled: { type: "boolean" },
    createdAt: { type: "string", format: "date-time" },
    updatedAt: { type: "string", format: "date-time" },
  },
  required: [
    "id",
    "name",
    "chainType",
    "nativeSymbol",
    "nativeDecimals",
    "rpcEndpoints",
    "confirmations",
    "scanIntervalMs",
    "gasStrategy",
    "collectorAddress",
    "minSweepWei",
    "enabled",
    "createdAt",
    "updatedAt",
  ],
};

export const ChainBodySchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    chainType: {
      type: "string",
      enum: ["evm", "utxo", "solana", "ton", "sui", "tron"],
    },
    chainId: { type: "integer" },
    nativeSymbol: { type: "string" },
    nativeDecimals: { type: "integer" },
    rpcEndpoints: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        properties: {
          url: { type: "string", format: "uri" },
        },
        required: ["url"],
      },
    },
    explorerUrl: { type: "string", format: "uri" },
    confirmations: { type: "integer" },
    scanIntervalMs: { type: "integer" },
    gasStrategy: { type: "string", enum: ["fixed", "legacy", "eip1559"] },
    collectorAddress: { type: "string" },
    minSweepWei: { type: "string" },
    enabled: { type: "boolean" },
  },
  required: [
    "id",
    "name",
    "chainType",
    "nativeSymbol",
    "rpcEndpoints",
    "collectorAddress",
  ],
};

export const ChainPatchSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    chainType: {
      type: "string",
      enum: ["evm", "utxo", "solana", "ton", "sui", "tron"],
    },
    chainId: { anyOf: [{ type: "integer" }, { type: "null" }] },
    nativeSymbol: { type: "string" },
    nativeDecimals: { type: "integer" },
    rpcEndpoints: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        properties: { url: { type: "string", format: "uri" } },
        required: ["url"],
      },
    },
    explorerUrl: {
      anyOf: [{ type: "string", format: "uri" }, { type: "null" }],
    },
    confirmations: { type: "integer" },
    scanIntervalMs: { type: "integer" },
    gasStrategy: { type: "string", enum: ["fixed", "legacy", "eip1559"] },
    collectorAddress: { type: "string" },
    minSweepWei: { type: "string" },
    enabled: { type: "boolean" },
  },
};

export const TokenSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    chainId: { type: "string" },
    symbol: { type: "string" },
    name: { type: "string" },
    tokenType: { type: "string" },
    contractAddress: { anyOf: [{ type: "string" }, { type: "null" }] },
    decimals: { type: "integer" },
    minSweepAmount: { type: "string" },
    sweepGasLimit: { anyOf: [{ type: "string" }, { type: "null" }] },
    enabled: { type: "boolean" },
    priority: { type: "integer" },
    createdAt: { type: "string", format: "date-time" },
    updatedAt: { type: "string", format: "date-time" },
  },
  required: [
    "id",
    "chainId",
    "symbol",
    "name",
    "tokenType",
    "decimals",
    "minSweepAmount",
    "enabled",
    "priority",
    "createdAt",
    "updatedAt",
  ],
};

export const TokenBodySchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    chainId: { type: "string" },
    symbol: { type: "string" },
    name: { type: "string" },
    tokenType: {
      type: "string",
      enum: ["native", "erc20", "bep20", "spl", "trc20"],
    },
    contractAddress: { type: "string" },
    decimals: { type: "integer" },
    minSweepAmount: { type: "string" },
    sweepGasLimit: { type: "string" },
    enabled: { type: "boolean" },
    priority: { type: "integer" },
  },
  required: ["chainId", "symbol", "name", "tokenType", "decimals"],
};

export const TokenPatchSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    symbol: { type: "string" },
    name: { type: "string" },
    tokenType: {
      type: "string",
      enum: ["native", "erc20", "bep20", "spl", "trc20"],
    },
    contractAddress: { anyOf: [{ type: "string" }, { type: "null" }] },
    decimals: { type: "integer" },
    minSweepAmount: { type: "string" },
    sweepGasLimit: { anyOf: [{ type: "string" }, { type: "null" }] },
    enabled: { type: "boolean" },
    priority: { type: "integer" },
  },
};

export const AccountAddressSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    chainId: { type: "string" },
    address: { type: "string" },
    derivationPath: { anyOf: [{ type: "string" }, { type: "null" }] },
    scanEnabled: { type: "boolean" },
    lastScannedAt: {
      anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
    },
    totalSweptAmount: { type: "string" },
    sweepCount: { type: "integer" },
  },
  required: ["id", "chainId", "address", "scanEnabled"],
};

export const AccountSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    label: { anyOf: [{ type: "string" }, { type: "null" }] },
    keyType: { type: "string" },
    riskScore: { type: "integer" },
    riskStatus: { type: "string" },
    failureCount: { type: "integer" },
    lastSuccessAt: {
      anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
    },
    lastFailureAt: {
      anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
    },
    addresses: {
      type: "array",
      items: AccountAddressSchemaDoc,
    },
  },
  required: ["id", "keyType", "riskScore", "riskStatus", "addresses"],
};

export const AccountBodySchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    keyType: { type: "string", enum: ["private_key", "mnemonic", "wif"] },
    secret: { type: "string" },
    label: { type: "string" },
    derivationPath: { type: "string" },
    chainIds: { type: "array", items: { type: "string" } },
    maxAddressCount: { type: "integer", minimum: 1, maximum: 100 },
    gapLimit: { type: "integer", minimum: 1, maximum: 100 },
  },
  required: ["keyType", "secret"],
};

export const RiskOverviewSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    accountId: { type: "string" },
    riskScore: { type: "integer" },
    riskStatus: { type: "string" },
    failureCount: { type: "integer" },
    lastSuccessAt: {
      anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
    },
    lastFailureAt: {
      anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
    },
    recentEvents: {
      type: "array",
      items: { type: "object", additionalProperties: true },
    },
  },
  required: [
    "accountId",
    "riskScore",
    "riskStatus",
    "failureCount",
    "recentEvents",
  ],
};

export const SchedulerStatusSchemaDoc: JsonSchema = {
  type: "object",
  additionalProperties: true,
};

export const SystemStatusSchemaDoc: JsonSchema = {
  type: "object",
  additionalProperties: true,
};

export const SweepResultSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    sweepId: { type: "string" },
    status: { type: "string" },
    txHash: { type: "string" },
    amount: { type: "string" },
  },
  required: ["sweepId", "status", "amount"],
};

export const SweepHistorySchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    chainId: { type: "string" },
    tokenId: { type: "string" },
    fromAddress: { type: "string" },
    amount: { type: "string" },
    status: { type: "string" },
    txHash: { anyOf: [{ type: "string" }, { type: "null" }] },
    createdAt: { type: "string", format: "date-time" },
  },
  required: [
    "id",
    "chainId",
    "tokenId",
    "fromAddress",
    "amount",
    "status",
    "createdAt",
  ],
};

export const SweepStatsSchemaDoc: JsonSchema = {
  type: "object",
  additionalProperties: true,
};

export const SweepTriggerBodySchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    accountAddressId: { type: "string" },
    tokenId: { type: "string" },
  },
  required: ["accountAddressId", "tokenId"],
};

export const AlertChannelSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    channelType: { type: "string" },
    config: { type: "object", additionalProperties: true },
    minSeverity: { type: "string" },
    enabled: { type: "boolean" },
    createdAt: { type: "string", format: "date-time" },
  },
  required: [
    "id",
    "name",
    "channelType",
    "config",
    "minSeverity",
    "enabled",
    "createdAt",
  ],
};

export const AlertChannelBodySchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    channelType: {
      type: "string",
      enum: ["webhook", "telegram", "email", "slack"],
    },
    config: { type: "object", additionalProperties: true },
    minSeverity: { type: "string", enum: ["info", "warning", "critical"] },
    enabled: { type: "boolean" },
  },
  required: ["name", "channelType", "config"],
};

export const AlertChannelPatchSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    config: { type: "object", additionalProperties: true },
    minSeverity: { type: "string", enum: ["info", "warning", "critical"] },
    enabled: { type: "boolean" },
  },
};

export const AlertTestBodySchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    channelId: { type: "string" },
    payload: { type: "object", additionalProperties: true },
  },
  required: ["channelId"],
};

export const AuthPrincipalSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    role: { type: "string" },
    principal: { type: "string" },
    source: { type: "string" },
  },
  required: ["role", "principal", "source"],
};

export const AuthTokenBodySchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    subject: { type: "string" },
    role: { type: "string", enum: ["admin", "operator", "read"] },
    expiresIn: { type: "string" },
  },
  required: ["subject", "role"],
};

export const AuthTokenResponseSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    data: {
      type: "object",
      properties: {
        token: { type: "string" },
        tokenType: { type: "string" },
        role: { type: "string" },
        subject: { type: "string" },
      },
      required: ["token", "tokenType", "role", "subject"],
    },
  },
  required: ["data"],
};

export const AuditLogSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    actor: { type: "string" },
    action: { type: "string" },
    resourceType: { type: "string" },
    resourceId: { anyOf: [{ type: "string" }, { type: "null" }] },
    ipAddress: { anyOf: [{ type: "string" }, { type: "null" }] },
    userAgent: { anyOf: [{ type: "string" }, { type: "null" }] },
    metadata: { type: "object", additionalProperties: true },
    createdAt: { type: "string", format: "date-time" },
  },
  required: ["id", "actor", "action", "resourceType", "createdAt"],
};

export const AuditQuerySchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    actor: { type: "string" },
    action: { type: "string" },
    page: { type: "integer", minimum: 1 },
    pageSize: { type: "integer", minimum: 1, maximum: 200 },
  },
};

export const HealthOkSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    status: { type: "string" },
    service: { type: "string" },
  },
  required: ["status", "service"],
};

export const HealthReadySchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    status: { type: "string" },
  },
  required: ["status"],
};

export const HealthLiveSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    status: { type: "string" },
    uptimeSeconds: { type: "integer" },
  },
  required: ["status", "uptimeSeconds"],
};

export const RpcHealthSchemaDoc: JsonSchema = {
  type: "object",
  properties: {
    url: { type: "string" },
    isHealthy: { type: "boolean" },
    latencyMs: { type: "integer" },
    blockNumber: { anyOf: [{ type: "integer" }, { type: "null" }] },
    errorMessage: { anyOf: [{ type: "string" }, { type: "null" }] },
    checkedAt: { type: "string", format: "date-time" },
  },
  required: ["url", "isHealthy", "latencyMs", "checkedAt"],
};

export const StandardErrorResponses: JsonSchema = {
  400: ApiErrorSchema,
  401: ApiErrorSchema,
  403: ApiErrorSchema,
  404: ApiErrorSchema,
  409: ApiErrorSchema,
  500: ApiErrorSchema,
};
