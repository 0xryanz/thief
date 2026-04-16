# 区块链余额扫描与归集系统（Blockchain Sweeper）
# 系统设计文档

| 字段       | 内容                        |
| ---------- | --------------------------- |
| 文档版本   | v1.0.0                      |
| 创建日期   | 2026-04-14                  |
| 文档状态   | 草稿                        |
| 技术栈     | TypeScript / Node.js        |

---

## 目录

1. [系统概述](#1-系统概述)
2. [术语定义](#2-术语定义)
3. [系统架构](#3-系统架构)
4. [模块设计](#4-模块设计)
   - 4.1 链配置管理
   - 4.2 Token 配置管理
   - 4.3 账户管理与恢复
   - 4.4 扫链引擎
   - 4.5 余额归集模块
   - 4.6 风控系统
   - 4.7 任务调度器
   - 4.8 通知与告警
5. [数据库设计](#5-数据库设计)
6. [CLI 设计](#6-cli-设计)
7. [API 设计](#7-api-设计)
8. [性能设计](#8-性能设计)
9. [安全设计](#9-安全设计)
10. [错误处理策略](#10-错误处理策略)
11. [监控与可观测性](#11-监控与可观测性)
12. [部署方案](#12-部署方案)
13. [测试策略](#13-测试策略)
14. [扩展规划](#14-扩展规划)
15. [附录](#15-附录)

---

## 1. 系统概述

### 1.1 背景与目标

**区块链余额扫描与归集系统（Blockchain Sweeper）** 是一个高性能的 TypeScript CLI 工具，支持多链多 Token 的自动扫描与余额归集，适用于交易所归集账户、钱包批量管理、资产迁移等场景。

**核心目标：**
- 支持可配置的多条区块链（EVM 兼容链、Bitcoin UTXO 链等）
- 支持每条链下可配置的多种代币（原生币 + ERC-20/BEP-20 等）
- 根据私钥或助记词恢复账户，实时扫描余额
- 发现余额后立即发起归集交易，将资产转移至指定归集地址
- 所有配置持久化于数据库，支持运行时动态更新
- 核心输出为 CLI，同时暴露 HTTP API 供 Web 应用调用

### 1.2 系统边界

```
┌─────────────────────────────────────────────────────────────────┐
│                     Blockchain Sweeper                          │
│                                                                 │
│  ┌──────────┐   ┌──────────────┐   ┌────────────────────────┐  │
│  │  CLI     │   │  HTTP API    │   │  Scheduler (Cron/Queue) │  │
│  └──────────┘   └──────────────┘   └────────────────────────┘  │
│         │               │                       │              │
│  ┌──────▼───────────────▼───────────────────────▼───────────┐  │
│  │                   Core Engine                             │  │
│  │  Chain Config │ Token Config │ Account Mgr │ Sweep Engine │  │
│  └──────────────────────────────────────────────────────────┘  │
│         │                                       │              │
│  ┌──────▼──────────┐                   ┌────────▼───────────┐  │
│  │    Database     │                   │   Blockchain RPC   │  │
│  │ (PostgreSQL/    │                   │  (ETH/Base/BTC...) │  │
│  │  SQLite)        │                   └────────────────────┘  │
│  └─────────────────┘                                           │
└─────────────────────────────────────────────────────────────────┘
```

### 1.3 非目标

- 不提供私钥生成功能（仅支持导入）
- 不支持智能合约交互（仅原生转账与 ERC-20 transfer）
- 不提供 Web 前端界面（仅 API，前端自行实现）

---

## 2. 术语定义

| 术语            | 说明                                                         |
| --------------- | ------------------------------------------------------------ |
| Chain           | 区块链网络，如 Ethereum Mainnet、Base、Bitcoin Mainnet       |
| Token           | 链上资产，包含原生币（ETH/BTC）和合约代币（ERC-20 等）       |
| Account         | 由私钥或助记词派生的链上地址                                 |
| Sweep           | 归集操作，将账户余额转移至指定目标地址                       |
| Collector       | 归集目标地址，每条链可配置独立的归集地址                     |
| Risk Score      | 账户/密钥的风控评分，影响扫描优先级与是否继续扫描            |
| Derivation Path | BIP-44 HD 钱包派生路径，如 `m/44'/60'/0'/0/0`                |
| RPC Endpoint    | 区块链节点 RPC 接口，用于查询余额和广播交易                  |

---

## 3. 系统架构

### 3.1 整体架构图

```
┌───────────────────────────────────────────────────────────────────────┐
│                          接入层 (Interface Layer)                      │
│                                                                       │
│    ┌──────────────────┐          ┌──────────────────────────────┐    │
│    │    CLI (Commander)│          │    REST API (Fastify/Express) │    │
│    │  sweeper scan     │          │  POST /accounts              │    │
│    │  sweeper config   │          │  GET  /chains                │    │
│    │  sweeper sweep    │          │  POST /sweep/trigger         │    │
│    └────────┬─────────┘          └──────────────┬───────────────┘    │
└─────────────┼──────────────────────────────────┼────────────────────┘
              │                                  │
┌─────────────▼──────────────────────────────────▼────────────────────┐
│                        业务层 (Business Layer)                        │
│                                                                      │
│  ┌────────────────┐  ┌─────────────────┐  ┌──────────────────────┐  │
│  │  ChainService  │  │  TokenService   │  │  AccountService      │  │
│  │  - CRUD chains │  │  - CRUD tokens  │  │  - import key/mnemonic│ │
│  │  - RPC health  │  │  - ABI cache    │  │  - derive addresses  │  │
│  └────────────────┘  └─────────────────┘  └──────────────────────┘  │
│                                                                      │
│  ┌────────────────┐  ┌─────────────────┐  ┌──────────────────────┐  │
│  │  ScanEngine    │  │  SweepEngine    │  │  RiskController      │  │
│  │  - balance     │  │  - build tx     │  │  - score tracking    │  │
│  │    polling     │  │  - sign & send  │  │  - priority queue    │  │
│  │  - batch RPC   │  │  - receipt wait │  │  - blacklist mgmt    │  │
│  └────────────────┘  └─────────────────┘  └──────────────────────┘  │
│                                                                      │
│  ┌────────────────┐  ┌─────────────────┐  ┌──────────────────────┐  │
│  │  TaskScheduler │  │  AlertService   │  │  MetricsService      │  │
│  │  - cron jobs   │  │  - Webhook      │  │  - Prometheus        │  │
│  │  - job queue   │  │  - Email/TG     │  │  - scan stats        │  │
│  └────────────────┘  └─────────────────┘  └──────────────────────┘  │
└──────────────────────────────────────────────────────────────────────┘
              │
┌─────────────▼──────────────────────────────────────────────────────┐
│                       基础设施层 (Infrastructure Layer)              │
│                                                                     │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────────────────────┐ │
│  │  Database    │  │  Key Store   │  │  RPC Pool                 │ │
│  │  (PostgreSQL │  │  (Encrypted  │  │  - multi-endpoint LB      │ │
│  │   / SQLite)  │  │   at rest)   │  │  - failover               │ │
│  └──────────────┘  └──────────────┘  └───────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────┘
```

### 3.2 数据流图

```
输入私钥/助记词
        │
        ▼
  AccountService
  (验证 + 加密存储)
        │
        ▼
  TaskScheduler
  (按优先级调度扫描任务)
        │
        ▼
  ScanEngine
  (批量查询余额 via RPC Pool)
        │
        ├── 余额 = 0 → 更新扫描时间，等待下次轮询
        │
        └── 余额 > 阈值 ──────────────────────────┐
                                                   ▼
                                          SweepEngine
                                          (构建 & 签名 & 广播交易)
                                                   │
                                          ┌────────┴────────┐
                                          ▼                 ▼
                                    交易成功          交易失败
                                    更新记录          RiskController
                                    发送通知          (降分/重试/标记)
```

---

## 4. 模块设计

### 4.1 链配置管理（ChainService）

#### 4.1.1 功能职责

- 维护支持的区块链列表及其 RPC 节点配置
- 支持 EVM 兼容链（Ethereum、Base、BSC、Polygon、Arbitrum 等）和 UTXO 链（Bitcoin、Litecoin 等）
- 运行时 RPC 节点健康检查与自动切换
- 链级别参数配置（区块确认数、Gas 策略、扫描间隔等）

#### 4.1.2 链类型抽象

```typescript
// 链类型枚举
enum ChainType {
  EVM = 'evm',       // Ethereum、Base、BSC 等
  UTXO = 'utxo',    // Bitcoin、Litecoin 等
  SOLANA = 'solana', // Solana（扩展）
  TON = 'ton',       // TON（扩展）
}

// 链配置接口
interface ChainConfig {
  id: string;                    // 唯一标识，如 "ethereum", "base"
  name: string;                  // 显示名称
  chainType: ChainType;
  chainId?: number;              // EVM chain ID
  nativeCurrency: {
    symbol: string;              // ETH / BTC / BNB
    decimals: number;
  };
  rpcEndpoints: RpcEndpoint[];   // 多个 RPC 端点，支持故障转移
  explorerUrl?: string;          // 区块浏览器
  confirmations: number;         // 交易确认区块数
  scanIntervalMs: number;        // 扫描间隔（毫秒）
  gasPriceStrategy: GasPriceStrategy;
  collectorAddress: string;      // 该链的归集目标地址
  minSweepAmountWei: string;     // 最小归集金额（防止扫描 dust）
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface RpcEndpoint {
  url: string;
  weight: number;               // 负载均衡权重
  maxRequestsPerSecond: number;
  isHealthy: boolean;
  lastCheckedAt: Date;
}

enum GasPriceStrategy {
  FIXED = 'fixed',
  LEGACY = 'legacy',            // gasPrice
  EIP1559 = 'eip1559',          // maxFeePerGas + maxPriorityFeePerGas
}
```

#### 4.1.3 RPC 池管理

- **加权轮询**：按 `weight` 字段分配请求
- **健康检查**：每 30 秒对所有端点发送 `eth_blockNumber` / `getblockcount` 探测
- **熔断降级**：连续失败 5 次的端点标记为 `isHealthy=false`，暂停 5 分钟后重试
- **请求限速**：根据 `maxRequestsPerSecond` 使用令牌桶算法限制请求速率

---

### 4.2 Token 配置管理（TokenService）

#### 4.2.1 功能职责

- 维护每条链支持的 Token 列表
- 原生币和合约代币统一接口
- ERC-20 ABI 缓存，避免重复请求

#### 4.2.2 数据结构

```typescript
interface TokenConfig {
  id: string;
  chainId: string;               // 关联的链 ID
  symbol: string;                // USDT / USDC / ETH
  name: string;
  tokenType: TokenType;
  contractAddress?: string;      // ERC-20 合约地址，原生币为空
  decimals: number;
  minSweepAmount: string;        // 最小归集金额（以 token 最小单位）
  sweepGasLimit?: string;        // 自定义 gas limit
  enabled: boolean;
  priority: number;              // 扫描优先级，数字越大越先扫
  createdAt: Date;
  updatedAt: Date;
}

enum TokenType {
  NATIVE = 'native',             // 原生币 ETH / BTC
  ERC20 = 'erc20',
  BEP20 = 'bep20',
  SPL = 'spl',                   // Solana token
}
```

---

### 4.3 账户管理与恢复（AccountService）

#### 4.3.1 功能职责

- 支持从私钥、助记词、WIF（Bitcoin）等多种方式导入账户
- HD 钱包：从助记词按 BIP-44 派生多个地址
- 私钥与助记词加密后存储，运行时解密
- 账户与链的多对多关联管理

#### 4.3.2 账户导入流程

```
助记词/私钥 输入
       │
       ▼
  格式校验
  (BIP-39 词表校验 / 私钥格式校验)
       │
       ├── 校验失败 → 返回错误，拒绝入库
       │
       ▼
  地址派生
  (EVM: ethers.js / BTC: bitcoinjs-lib)
       │
       ▼
  加密存储
  (AES-256-GCM, key 来自 KMS 或环境变量)
       │
       ▼
  写入数据库
  (accounts 表，raw 密钥仅密文存储)
       │
       ▼
  初始化风控评分 (riskScore = 100)
  加入扫描任务队列
```

#### 4.3.3 HD 钱包派生策略

```typescript
interface DerivationConfig {
  mnemonic: string;              // 12/24 个助记词
  passphrase?: string;           // BIP-39 可选密语
  derivationPaths: string[];     // ["m/44'/60'/0'/0/0", "m/44'/60'/0'/0/1", ...]
  maxAddressCount: number;       // 最大派生地址数量，默认 20
  gapLimit: number;              // BTC 地址间隔限制，默认 20
}
```

#### 4.3.4 账户数据结构

```typescript
interface Account {
  id: string;                    // UUID
  label?: string;                // 用户备注
  keyType: KeyType;              // PRIVATE_KEY / MNEMONIC / WIF
  encryptedKey: string;          // AES-256-GCM 密文
  keyIv: string;                 // 加密 IV
  keyTag: string;                // GCM 认证标签
  addresses: AccountAddress[];   // 派生的地址列表
  riskScore: number;             // 风控评分 0-100
  riskStatus: RiskStatus;        // ACTIVE / DEGRADED / SUSPENDED / BLACKLISTED
  failureCount: number;          // 累计失败次数
  lastSuccessAt?: Date;
  lastFailureAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

interface AccountAddress {
  id: string;
  accountId: string;
  chainId: string;
  address: string;               // 链上地址
  derivationPath?: string;       // HD 派生路径
  scanEnabled: boolean;
  lastScannedAt?: Date;
  totalSweptAmount: string;      // 累计归集金额（以 wei/satoshi 计）
  sweepCount: number;
}

enum KeyType {
  PRIVATE_KEY = 'private_key',
  MNEMONIC = 'mnemonic',
  WIF = 'wif',                   // Bitcoin WIF 格式
}

enum RiskStatus {
  ACTIVE = 'active',             // 正常扫描
  DEGRADED = 'degraded',         // 降低频率扫描
  SUSPENDED = 'suspended',       // 暂停扫描，等待人工确认
  BLACKLISTED = 'blacklisted',   // 黑名单，永久停止
}
```

---

### 4.4 扫链引擎（ScanEngine）

#### 4.4.1 功能职责

- 高并发、低延迟地扫描多链多地址余额
- 按优先级批量批处理，减少 RPC 请求次数
- 支持 Multicall 合约批量查询 ERC-20 余额
- 增量扫描：记录最后扫描区块，避免重复工作

#### 4.4.2 扫描策略

```
┌─────────────────────────────────────────────────────┐
│                    扫描优先级队列                      │
│                                                     │
│  Priority 1: riskScore > 80, lastScanned > 10min   │
│  Priority 2: riskScore 50-80, lastScanned > 30min  │
│  Priority 3: riskScore < 50, lastScanned > 60min   │
│  Priority 4: DEGRADED accounts                     │
└─────────────────────────────────────────────────────┘
                        │
                        ▼
┌─────────────────────────────────────────────────────┐
│               批量 RPC 查询                          │
│                                                     │
│  EVM:  eth_call (Multicall3) 单批最多 500 个地址    │
│  BTC:  Electrum/Esplora API 批量 UTXO 查询          │
└─────────────────────────────────────────────────────┘
                        │
                        ▼
                  并发处理结果
                  (p-limit 控制并发数)
```

#### 4.4.3 Multicall 批量查询（EVM）

EVM 链使用 [Multicall3](https://www.multicall3.com/) 合约，单笔 `eth_call` 最多聚合 500 个余额查询，大幅降低 RPC 请求数量。

```typescript
interface ScanBatch {
  chainId: string;
  addresses: string[];           // 单批地址列表
  tokens: TokenConfig[];         // 需要查询的 Token
  blockNumber?: number;          // 可选：查询特定区块高度
}

interface ScanResult {
  address: string;
  chainId: string;
  tokenId: string;
  balance: bigint;
  blockNumber: number;
  scannedAt: Date;
}
```

#### 4.4.4 扫描频率控制

| 账户状态   | 扫描间隔 | 说明                   |
| ---------- | -------- | ---------------------- |
| ACTIVE     | 链配置值 | 默认每链 15-60 秒      |
| DEGRADED   | ×5       | 失败账户降低频率       |
| SUSPENDED  | 停止     | 等待人工审核           |
| BLACKLISTED| 永久停止 | 不再扫描               |

---

### 4.5 余额归集模块（SweepEngine）

#### 4.5.1 功能职责

- 当扫描发现余额 > 最小归集阈值时，立即触发归集
- 构建、签名、广播交易
- 等待交易确认，更新状态
- 支持 EIP-1559 Gas 估算与动态调整
- 处理归集失败后的重试逻辑

#### 4.5.2 归集流程（EVM）

```
发现余额 > minSweepAmount
        │
        ▼
  查询当前 Gas Price
  (EIP-1559: estimateMaxFeePerGas)
        │
        ▼
  预估 Gas 消耗
  (eth_estimateGas)
        │
        ▼
  计算净归集金额
  = balance - gasPrice × gasLimit - reserveBuffer
        │
        ├── 净金额 ≤ 0 → 记录为 "gas_insufficient"，跳过
        │
        ▼
  构建交易
  (to: collectorAddress, value: netAmount)
        │
        ▼
  解密私钥，签名交易
  (ethers.Wallet.signTransaction)
        │
        ▼
  广播交易 (eth_sendRawTransaction)
        │
        ▼
  等待收据 (轮询 eth_getTransactionReceipt)
        │
        ├── status=1 → 记录成功，发送通知，清除私钥内存
        │
        └── status=0 / 超时 → 记录失败，触发风控评分
```

#### 4.5.3 Bitcoin 归集（UTXO）

Bitcoin 归集基于 UTXO 模型，需要：
1. 查询地址所有 UTXO（通过 Electrum/Esplora API）
2. 使用 UTXO 选择算法（BNB/Largest-First）构建输入
3. 计算手续费（sats/vbyte × 估算大小）
4. 构建并签名原始交易（bitcoinjs-lib）
5. 广播并等待确认

#### 4.5.4 归集事务记录

```typescript
interface SweepTransaction {
  id: string;
  accountAddressId: string;
  chainId: string;
  tokenId: string;
  fromAddress: string;
  toAddress: string;             // collectorAddress
  amount: string;                // 归集金额（token 最小单位）
  txHash?: string;
  gasUsed?: string;
  gasCost?: string;
  status: SweepStatus;
  failureReason?: string;
  retryCount: number;
  createdAt: Date;
  confirmedAt?: Date;
}

enum SweepStatus {
  PENDING = 'pending',
  BROADCASTED = 'broadcasted',
  CONFIRMED = 'confirmed',
  FAILED = 'failed',
  GAS_INSUFFICIENT = 'gas_insufficient',
  SKIPPED = 'skipped',           // 余额低于阈值
}
```

---

### 4.6 风控系统（RiskController）

#### 4.6.1 设计原则

私钥与助记词属于极高敏感信息，需要对账户的有效性进行全生命周期管控：
- 持续无效的密钥降低优先级，减少无效 RPC 消耗
- 达到阈值后自动暂停并告警，防止资源浪费
- 疑似被盗或异常的账户自动加入黑名单

#### 4.6.2 风控评分规则

| 事件                   | 评分变化 | 说明                        |
| ---------------------- | -------- | --------------------------- |
| 归集成功               | +5       | 上限 100                    |
| 签名成功（无余额）     | +1       | 证明密钥有效                |
| 交易广播失败           | -10      |                             |
| 私钥解密失败           | -20      | 可能密钥损坏                |
| 余额异常减少（非归集） | -30      | 可能账户被盗，告警           |
| 连续 5 次失败          | -50      | 触发状态降级                |
| RPC 超时（非账户问题） | 0        | 不计入账户评分              |

#### 4.6.3 状态机转换

```
                   riskScore < 70
ACTIVE ─────────────────────────────► DEGRADED
  ▲                                      │
  │ 人工恢复                             │ riskScore < 30
  │                                      ▼
  └──────────────────────────────── SUSPENDED
                                         │
                                         │ 人工确认 or 自动规则
                                         ▼
                                   BLACKLISTED
```

#### 4.6.4 异常检测规则

```typescript
interface RiskRule {
  ruleId: string;
  name: string;
  // 余额突然减少超过 50% 且无对应归集记录 → 疑似被盗
  // 同一私钥在 1 小时内触发 > 100 次 decode 操作 → 疑似暴力破解
  // 归集目标地址在黑名单中 → 阻止操作
  condition: (context: RiskContext) => boolean;
  action: RiskAction;
  severity: 'low' | 'medium' | 'high' | 'critical';
}

enum RiskAction {
  WARN = 'warn',
  DEGRADE = 'degrade',
  SUSPEND = 'suspend',
  BLACKLIST = 'blacklist',
  BLOCK_SWEEP = 'block_sweep',
}
```

---

### 4.7 任务调度器（TaskScheduler）

#### 4.7.1 架构选型

- **轻量部署**：使用 `node-cron` + 内存优先队列（p-queue）
- **生产部署**：使用 **BullMQ**（基于 Redis）实现分布式任务队列，支持多进程扩展

#### 4.7.2 任务类型

| 任务类型          | 触发方式       | 描述                                  |
| ----------------- | -------------- | ------------------------------------- |
| `SCAN_BALANCE`    | 定时 + 事件    | 扫描单个地址所有配置 Token 的余额     |
| `SWEEP_TOKEN`     | 余额发现后触发 | 执行单个 Token 归集                   |
| `HEALTH_CHECK`    | 每 30s 定时    | 检查所有 RPC 端点健康状态             |
| `RISK_EVALUATE`   | 每 5min 定时   | 重新评估所有账户风控评分              |
| `SWEEP_RETRY`     | 失败后延迟触发 | 指数退避重试失败的归集交易            |
| `REPORT_GENERATE` | 每日定时       | 生成归集汇总报告                      |

#### 4.7.3 并发控制

```typescript
const concurrencyConfig = {
  scanWorkers: 50,         // 并发扫描工作线程数
  sweepWorkers: 10,        // 并发归集工作线程数（数量少以防 nonce 冲突）
  rpcConcurrency: 20,      // 单链 RPC 并发上限
  retryDelay: {
    initial: 1000,         // 首次重试延迟 1s
    multiplier: 2,         // 指数退避倍数
    maxDelay: 300000,      // 最大延迟 5min
    maxAttempts: 5,        // 最大重试次数
  },
};
```

---

### 4.8 通知与告警（AlertService）

#### 4.8.1 通知场景

| 场景                     | 级别     | 通知方式                |
| ------------------------ | -------- | ----------------------- |
| 归集成功                 | INFO     | Webhook / 日志          |
| 归集失败 3 次            | WARNING  | Webhook / Telegram      |
| 账户风控降级             | WARNING  | Webhook / Email         |
| 账户暂停/黑名单          | CRITICAL | Webhook / Email / Telegram |
| RPC 节点全部不可用       | CRITICAL | 全部渠道                |
| 疑似账户被盗             | CRITICAL | 全部渠道                |
| 日归集汇总               | INFO     | Email                   |

#### 4.8.2 通知渠道配置

```typescript
interface AlertChannel {
  type: 'webhook' | 'telegram' | 'email' | 'slack';
  config: Record<string, string>;  // url / chatId / smtpConfig
  minSeverity: 'info' | 'warning' | 'critical';
  enabled: boolean;
}
```

---

## 5. 数据库设计

### 5.1 选型说明

| 场景        | 推荐        | 说明                                  |
| ----------- | ----------- | ------------------------------------- |
| 开发/单机   | SQLite      | 零配置，文件数据库                    |
| 生产        | PostgreSQL  | 支持高并发写入，JSONB 灵活存储        |

使用 **Drizzle ORM** 或 **Prisma** 管理 Schema，支持迁移。

### 5.2 核心表结构

#### `chains`

```sql
CREATE TABLE chains (
  id               TEXT PRIMARY KEY,          -- 'ethereum', 'base', 'bitcoin'
  name             TEXT NOT NULL,
  chain_type       TEXT NOT NULL,             -- 'evm' | 'utxo'
  chain_id         INTEGER,                   -- EVM chain ID
  native_symbol    TEXT NOT NULL,
  native_decimals  INTEGER NOT NULL DEFAULT 18,
  rpc_endpoints    JSONB NOT NULL,            -- RpcEndpoint[]
  explorer_url     TEXT,
  confirmations    INTEGER NOT NULL DEFAULT 12,
  scan_interval_ms INTEGER NOT NULL DEFAULT 30000,
  gas_strategy     TEXT NOT NULL DEFAULT 'eip1559',
  collector_address TEXT NOT NULL,
  min_sweep_wei    TEXT NOT NULL DEFAULT '0',
  enabled          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

#### `tokens`

```sql
CREATE TABLE tokens (
  id                TEXT PRIMARY KEY,
  chain_id          TEXT NOT NULL REFERENCES chains(id),
  symbol            TEXT NOT NULL,
  name              TEXT NOT NULL,
  token_type        TEXT NOT NULL,            -- 'native' | 'erc20'
  contract_address  TEXT,
  decimals          INTEGER NOT NULL,
  min_sweep_amount  TEXT NOT NULL DEFAULT '0',
  sweep_gas_limit   TEXT,
  enabled           BOOLEAN NOT NULL DEFAULT TRUE,
  priority          INTEGER NOT NULL DEFAULT 10,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(chain_id, contract_address)
);
```

#### `accounts`

```sql
CREATE TABLE accounts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label           TEXT,
  key_type        TEXT NOT NULL,              -- 'private_key' | 'mnemonic' | 'wif'
  encrypted_key   TEXT NOT NULL,             -- AES-256-GCM 密文 (base64)
  key_iv          TEXT NOT NULL,
  key_tag         TEXT NOT NULL,
  risk_score      INTEGER NOT NULL DEFAULT 100,
  risk_status     TEXT NOT NULL DEFAULT 'active',
  failure_count   INTEGER NOT NULL DEFAULT 0,
  last_success_at TIMESTAMPTZ,
  last_failure_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

#### `account_addresses`

```sql
CREATE TABLE account_addresses (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  chain_id         TEXT NOT NULL REFERENCES chains(id),
  address          TEXT NOT NULL,
  derivation_path  TEXT,
  scan_enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  last_scanned_at  TIMESTAMPTZ,
  total_swept_amount TEXT NOT NULL DEFAULT '0',
  sweep_count      INTEGER NOT NULL DEFAULT 0,
  UNIQUE(chain_id, address)
);

CREATE INDEX idx_account_addresses_scan
  ON account_addresses(chain_id, scan_enabled, last_scanned_at);
```

#### `sweep_transactions`

```sql
CREATE TABLE sweep_transactions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_address_id  UUID NOT NULL REFERENCES account_addresses(id),
  chain_id            TEXT NOT NULL,
  token_id            TEXT NOT NULL,
  from_address        TEXT NOT NULL,
  to_address          TEXT NOT NULL,
  amount              TEXT NOT NULL,
  tx_hash             TEXT,
  gas_used            TEXT,
  gas_cost            TEXT,
  status              TEXT NOT NULL DEFAULT 'pending',
  failure_reason      TEXT,
  retry_count         INTEGER NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at        TIMESTAMPTZ,
  UNIQUE(tx_hash, chain_id)
);

CREATE INDEX idx_sweep_status ON sweep_transactions(status, created_at);
CREATE INDEX idx_sweep_account ON sweep_transactions(account_address_id, created_at);
```

#### `scan_records`

```sql
CREATE TABLE scan_records (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_address_id UUID NOT NULL REFERENCES account_addresses(id),
  chain_id           TEXT NOT NULL,
  token_id           TEXT NOT NULL,
  balance            TEXT NOT NULL,
  block_number       BIGINT,
  scanned_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_scan_records_lookup
  ON scan_records(account_address_id, token_id, scanned_at DESC);
```

#### `risk_events`

```sql
CREATE TABLE risk_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES accounts(id),
  event_type   TEXT NOT NULL,
  score_delta  INTEGER NOT NULL,
  score_after  INTEGER NOT NULL,
  description  TEXT,
  metadata     JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

#### `alert_channels`

```sql
CREATE TABLE alert_channels (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name         TEXT NOT NULL,
  channel_type TEXT NOT NULL,
  config       JSONB NOT NULL,
  min_severity TEXT NOT NULL DEFAULT 'warning',
  enabled      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 6. CLI 设计

### 6.1 命令结构

```
sweeper
├── chain
│   ├── add          添加链配置
│   ├── list         列出所有链
│   ├── update       更新链配置
│   ├── remove       删除链配置
│   └── health       检查 RPC 节点健康状态
│
├── token
│   ├── add          添加 Token 配置
│   ├── list         列出指定链的 Token
│   ├── update       更新 Token 配置
│   └── remove       删除 Token
│
├── account
│   ├── import       导入私钥/助记词
│   ├── list         列出账户（不展示明文密钥）
│   ├── remove       移除账户
│   ├── risk         查看账户风控状态
│   └── restore      人工恢复暂停账户
│
├── scan
│   ├── start        启动持续扫描守护进程
│   ├── once         单次扫描所有账户
│   ├── status       查看当前扫描状态
│   └── stop         停止守护进程
│
├── sweep
│   ├── trigger      手动触发指定账户归集
│   ├── history      查看归集历史记录
│   └── stats        归集统计报表
│
├── server
│   └── start        启动 API 服务器
│
└── config
    ├── init         初始化数据库和配置
    ├── export       导出配置（不含密钥）
    └── import       导入配置
```

### 6.2 关键命令示例

```bash
# 添加 Ethereum 链
sweeper chain add \
  --id ethereum \
  --name "Ethereum Mainnet" \
  --type evm \
  --chain-id 1 \
  --rpc https://rpc.ankr.com/eth \
  --collector 0xYourCollectorAddress \
  --confirmations 12

# 添加 USDT Token（Ethereum）
sweeper token add \
  --chain ethereum \
  --symbol USDT \
  --contract 0xdAC17F958D2ee523a2206206994597C13D831ec7 \
  --decimals 6 \
  --min-sweep 10000000

# 导入助记词账户（终端交互输入，不在命令行明文传递）
sweeper account import --type mnemonic

# 启动扫描守护进程
sweeper scan start --concurrency 50 --daemon

# 查看扫描状态
sweeper scan status
# 输出示例:
# ✓ Running  |  Chains: 4  |  Accounts: 1,203  |  Active: 891
# Last Sweep: 2026-04-14 12:34:56  |  Total Swept: $48,293.12
# Queue: [SCAN: 234 pending]  [SWEEP: 3 pending]
```

---

## 7. API 设计

### 7.1 基本规范

| 规范       | 说明                                              |
| ---------- | ------------------------------------------------- |
| 协议       | HTTPS                                             |
| 格式       | JSON                                              |
| 认证       | Bearer Token（JWT）或 API Key（Header: X-API-Key）|
| 版本控制   | URL 路径前缀 `/api/v1/`                           |
| 分页       | `?page=1&pageSize=20`                             |
| 错误格式   | `{ "error": { "code": "...", "message": "..." } }`|

### 7.2 接口列表

#### 链管理

| Method | Path              | 描述               |
| ------ | ----------------- | ------------------ |
| GET    | `/api/v1/chains`  | 获取链列表         |
| POST   | `/api/v1/chains`  | 新增链配置         |
| GET    | `/api/v1/chains/:id` | 获取链详情      |
| PATCH  | `/api/v1/chains/:id` | 更新链配置      |
| DELETE | `/api/v1/chains/:id` | 删除链          |
| GET    | `/api/v1/chains/:id/health` | RPC 健康状态 |

#### Token 管理

| Method | Path                         | 描述             |
| ------ | ---------------------------- | ---------------- |
| GET    | `/api/v1/tokens`             | 获取所有 Token   |
| POST   | `/api/v1/tokens`             | 新增 Token       |
| GET    | `/api/v1/tokens/:id`         | 获取 Token 详情  |
| PATCH  | `/api/v1/tokens/:id`         | 更新 Token       |
| DELETE | `/api/v1/tokens/:id`         | 删除 Token       |

#### 账户管理

| Method | Path                              | 描述                     |
| ------ | --------------------------------- | ------------------------ |
| GET    | `/api/v1/accounts`                | 获取账户列表（不含密钥） |
| POST   | `/api/v1/accounts`                | 导入账户                 |
| GET    | `/api/v1/accounts/:id`            | 获取账户详情             |
| DELETE | `/api/v1/accounts/:id`            | 删除账户                 |
| GET    | `/api/v1/accounts/:id/addresses`  | 获取账户派生地址列表     |
| GET    | `/api/v1/accounts/:id/risk`       | 获取账户风控详情         |
| POST   | `/api/v1/accounts/:id/restore`    | 恢复暂停账户             |

#### 扫描控制

| Method | Path                    | 描述               |
| ------ | ----------------------- | ------------------ |
| GET    | `/api/v1/scan/status`   | 获取扫描状态       |
| POST   | `/api/v1/scan/start`    | 启动扫描           |
| POST   | `/api/v1/scan/stop`     | 停止扫描           |
| POST   | `/api/v1/scan/trigger`  | 触发单次全量扫描   |

#### 归集管理

| Method | Path                                | 描述               |
| ------ | ----------------------------------- | ------------------ |
| GET    | `/api/v1/sweeps`                    | 获取归集历史       |
| GET    | `/api/v1/sweeps/:id`                | 获取归集详情       |
| POST   | `/api/v1/sweeps/trigger`            | 手动触发归集       |
| GET    | `/api/v1/sweeps/stats`              | 归集统计数据       |

#### 告警配置

| Method | Path                       | 描述               |
| ------ | -------------------------- | ------------------ |
| GET    | `/api/v1/alerts/channels`  | 获取告警渠道列表   |
| POST   | `/api/v1/alerts/channels`  | 新增告警渠道       |
| PATCH  | `/api/v1/alerts/channels/:id` | 更新告警渠道    |
| DELETE | `/api/v1/alerts/channels/:id` | 删除告警渠道    |
| POST   | `/api/v1/alerts/test`      | 发送测试告警       |

### 7.3 关键响应示例

```json
// POST /api/v1/sweeps/trigger
// Request
{
  "accountId": "uuid...",
  "chainId": "ethereum",
  "tokenId": "usdt-ethereum",
  "force": false
}

// Response
{
  "data": {
    "sweepId": "uuid...",
    "status": "pending",
    "estimatedAmount": "1500000000",
    "queuedAt": "2026-04-14T12:00:00Z"
  }
}
```

```json
// GET /api/v1/sweeps/stats
// Response
{
  "data": {
    "total": {
      "count": 3821,
      "successRate": 0.987,
      "totalUsdValue": "48293.12"
    },
    "byChain": {
      "ethereum": { "count": 1203, "totalUsdValue": "32100.00" },
      "base": { "count": 890, "totalUsdValue": "9800.00" }
    },
    "last24h": {
      "count": 42,
      "totalUsdValue": "1203.40"
    }
  }
}
```

### 7.4 Webhook 事件

系统支持向配置的 Webhook URL 推送以下事件：

```typescript
type WebhookEvent =
  | 'sweep.completed'      // 归集成功
  | 'sweep.failed'         // 归集失败
  | 'account.degraded'     // 账户降级
  | 'account.suspended'    // 账户暂停
  | 'rpc.unhealthy'        // RPC 节点异常
  | 'security.anomaly';    // 安全异常
```

---

## 8. 性能设计

### 8.1 性能目标

| 指标                   | 目标值                     |
| ---------------------- | -------------------------- |
| 单链扫描吞吐量         | ≥ 1,000 地址/秒            |
| 余额发现到归集延迟     | ≤ 5 秒                     |
| API 响应时间（P99）    | ≤ 200ms                    |
| 数据库查询（P95）      | ≤ 50ms                     |
| 内存占用（1万账户）    | ≤ 512MB                    |

### 8.2 关键优化措施

#### RPC 批量请求

```typescript
// 使用 Multicall3 单次请求替代 N 次单独调用
// 1000 个地址查询 ETH 余额：1 次 RPC vs 1000 次 RPC
const multicallResults = await multicall3.aggregate3([
  ...addresses.map(addr => ({
    target: MULTICALL3_ADDRESS,
    callData: encodeFunctionData('getEthBalance', [addr]),
  }))
]);
```

#### 分层缓存

```
L1: 进程内 LRU Cache
    - Token ABI（永久缓存，内容不变）
    - 链配置（TTL 60s）
    - Gas Price（TTL 15s）

L2: Redis（可选，多进程共享）
    - 最新余额快照（TTL 30s）
    - Nonce 锁（防止并发归集同账户导致 nonce 冲突）
```

#### 数据库优化

- 扫描任务查询走覆盖索引（`chain_id, scan_enabled, last_scanned_at`）
- 归集记录按月分区存储，历史数据归档
- 读写分离（生产环境）：扫描状态查询走只读副本

#### 并发安全

- 同一地址的归集操作加分布式锁（Redis SETNX / DB 行级锁）
- Nonce 管理器：为每个地址维护本地 nonce 序列，避免并发广播导致 nonce 冲突

---

## 9. 安全设计

### 9.1 密钥存储安全

```
┌────────────────────────────────────────────────────────┐
│                    密钥存储架构                         │
│                                                        │
│  原始私钥/助记词                                        │
│       │                                               │
│       ▼                                               │
│  AES-256-GCM 加密                                     │
│  (加密密钥来源: ENV 变量 or AWS KMS or HashiCorp Vault) │
│       │                                               │
│       ▼                                               │
│  密文存入数据库                                        │
│  (encrypted_key + iv + auth_tag)                      │
│                                                        │
│  ⚠ 内存中解密的私钥生命周期 ≤ 单次操作时间            │
│  ⚠ 操作完成后立即清零内存 (Buffer.fill(0))            │
└────────────────────────────────────────────────────────┘
```

### 9.2 安全措施清单

| 类别           | 措施                                                          |
| -------------- | ------------------------------------------------------------- |
| **密钥保护**   | AES-256-GCM 加密存储，运行时解密后立即清零内存                |
| **传输安全**   | API 强制 HTTPS，内部 RPC 通信建议 HTTPS                       |
| **访问控制**   | API Key 或 JWT，支持 IP 白名单，最小权限原则                  |
| **审计日志**   | 所有密钥访问、配置变更、归集操作均写入不可篡改日志            |
| **数据库**     | 数据库连接加密，敏感字段（encrypted_key）禁止日志输出         |
| **注入防护**   | ORM 参数化查询，禁止拼接 SQL                                  |
| **速率限制**   | API 接口限速，CLI 导入操作有频率限制                          |
| **密钥轮换**   | 支持 Master Key 轮换，重新加密所有密文                        |
| **环境隔离**   | 测试环境禁止连接主网 RPC，通过链 ID 白名单控制                |
| **操作审批**   | 删除账户、修改归集地址等高危操作需二次确认（CLI 交互 / API 签名） |

### 9.3 私钥内存安全

```typescript
async function decryptAndUse<T>(
  encryptedKey: string,
  iv: string,
  tag: string,
  operation: (key: Buffer) => Promise<T>
): Promise<T> {
  const keyBuffer = decrypt(encryptedKey, iv, tag); // AES-256-GCM 解密
  try {
    return await operation(keyBuffer);
  } finally {
    keyBuffer.fill(0); // 使用后立即清零，防止 GC 前内存泄露
  }
}
```

---

## 10. 错误处理策略

### 10.1 错误分类

| 错误类型           | 说明                                  | 处理策略                         |
| ------------------ | ------------------------------------- | -------------------------------- |
| **RPC 错误**       | 节点超时、限速、连接拒绝              | 切换备用 RPC，指数退避重试       |
| **签名错误**       | 私钥损坏或密码错误                    | 触发风控，降分，记录事件         |
| **Gas 不足**       | 账户余额不够支付手续费                | 标记 `gas_insufficient`，跳过   |
| **Nonce 冲突**     | 并发广播导致 nonce 重复               | 等待确认后重试，更新 nonce 状态  |
| **合约调用错误**   | ERC-20 transfer revert                | 记录失败原因，触发告警           |
| **数据库错误**     | 连接断开、死锁                        | 自动重连，事务回滚               |
| **配置错误**       | 无效链 ID、错误归集地址               | 启动时 schema 校验，拒绝启动     |
| **网络错误**       | DNS 解析失败、代理错误                | 重试 + 熔断                      |

### 10.2 重试策略

```typescript
const retryPolicy = {
  rpc: {
    maxAttempts: 3,
    backoff: 'exponential',
    initialDelay: 500,
    maxDelay: 10000,
    retryOn: ['ETIMEDOUT', 'ECONNREFUSED', 'rate_limited'],
  },
  sweep: {
    maxAttempts: 5,
    backoff: 'exponential',
    initialDelay: 1000,
    maxDelay: 300000,
    retryOn: ['nonce_too_low', 'transaction_underpriced'],
    noRetryOn: ['insufficient_funds', 'invalid_address'],
  },
};
```

### 10.3 错误上下文记录

所有错误均携带结构化上下文：

```typescript
interface StructuredError {
  code: string;          // 'RPC_TIMEOUT' | 'SIGN_FAILED' | ...
  message: string;
  context: {
    chainId?: string;
    tokenId?: string;
    address?: string;    // 不记录私钥
    txHash?: string;
    blockNumber?: number;
    rpcUrl?: string;     // 隐藏 API Key
  };
  cause?: Error;
  timestamp: Date;
  traceId: string;       // 关联同一操作的所有日志
}
```

---

## 11. 监控与可观测性

### 11.1 日志

- **格式**：结构化 JSON（`pino` / `winston`）
- **级别**：`debug` / `info` / `warn` / `error` / `fatal`
- **敏感信息**：日志中自动 redact `encryptedKey`、`mnemonic`、`privateKey` 字段
- **追踪**：每个扫描/归集操作携带唯一 `traceId`

### 11.2 Metrics（Prometheus）

```
# 扫描相关
sweeper_scan_total{chain, status}
sweeper_scan_duration_seconds{chain}
sweeper_balance_discovered_total{chain, token}

# 归集相关
sweeper_sweep_total{chain, token, status}
sweeper_sweep_amount_total{chain, token}
sweeper_sweep_gas_cost_total{chain}

# 风控相关
sweeper_account_risk_score{account_id, chain}
sweeper_account_status_total{status}

# 基础设施
sweeper_rpc_request_total{chain, endpoint, status}
sweeper_rpc_latency_seconds{chain, endpoint}
sweeper_db_query_duration_seconds{operation}
sweeper_queue_depth{queue_name}
```

### 11.3 健康检查端点

```
GET /health          基础存活检查
GET /health/ready    就绪检查（DB + RPC 连接检查）
GET /health/live     活跃检查（内存 + 队列健康）
GET /metrics         Prometheus metrics
```

---

## 12. 部署方案

### 12.1 项目结构

```
blockchain-sweeper/
├── src/
│   ├── cli/                    # CLI 入口与命令
│   │   ├── index.ts
│   │   └── commands/
│   ├── api/                    # HTTP API 服务
│   │   ├── server.ts
│   │   ├── routes/
│   │   └── middlewares/
│   ├── core/                   # 核心业务逻辑
│   │   ├── chain/
│   │   ├── token/
│   │   ├── account/
│   │   ├── scan/
│   │   ├── sweep/
│   │   ├── risk/
│   │   └── scheduler/
│   ├── db/                     # 数据库 Schema 与迁移
│   │   ├── schema.ts
│   │   └── migrations/
│   ├── adapters/               # 区块链适配层
│   │   ├── evm/
│   │   └── bitcoin/
│   ├── lib/                    # 工具库
│   │   ├── crypto.ts           # 加密/解密
│   │   ├── rpc-pool.ts
│   │   └── logger.ts
│   └── types/
├── tests/
│   ├── unit/
│   ├── integration/
│   └── e2e/
├── docker/
│   ├── Dockerfile
│   └── docker-compose.yml
├── .env.example
├── package.json
├── tsconfig.json
└── drizzle.config.ts
```

### 12.2 环境变量

```env
# 数据库
DATABASE_URL=postgresql://user:pass@localhost:5432/sweeper

# 密钥加密
MASTER_KEY=<32字节 hex，用于加密私钥>
# 生产环境推荐使用 KMS
KMS_KEY_ARN=arn:aws:kms:...

# API 认证
API_SECRET=<随机生成>
JWT_SECRET=<随机生成>

# Redis（可选，用于分布式队列）
REDIS_URL=redis://localhost:6379

# 日志
LOG_LEVEL=info
LOG_FORMAT=json

# Telegram 告警（可选）
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
```

### 12.3 Docker 部署

```yaml
# docker-compose.yml
services:
  sweeper:
    build: .
    command: sweeper scan start --daemon
    environment:
      - DATABASE_URL=${DATABASE_URL}
      - MASTER_KEY=${MASTER_KEY}
    depends_on:
      - postgres
      - redis
    restart: unless-stopped

  sweeper-api:
    build: .
    command: sweeper server start --port 3000
    ports:
      - "3000:3000"
    environment:
      - DATABASE_URL=${DATABASE_URL}
      - MASTER_KEY=${MASTER_KEY}
    restart: unless-stopped

  postgres:
    image: postgres:16-alpine
    volumes:
      - pgdata:/var/lib/postgresql/data

  redis:
    image: redis:7-alpine

volumes:
  pgdata:
```

### 12.4 扩展方案

| 规模             | 部署方案                                                  |
| ---------------- | --------------------------------------------------------- |
| 小规模（< 1万账户） | 单进程 CLI，SQLite，无 Redis                           |
| 中规模（1-10万）  | 单机多进程，PostgreSQL，Redis 队列                       |
| 大规模（> 10万）  | Kubernetes 水平扩展，分链部署独立 Scanner，消息队列分片 |

---

## 13. 测试策略

### 13.1 测试分层

| 层级            | 工具             | 覆盖率目标 | 重点                                   |
| --------------- | ---------------- | ---------- | -------------------------------------- |
| 单元测试        | Vitest           | ≥ 80%      | 业务逻辑、工具函数、风控规则            |
| 集成测试        | Vitest + testcontainers | ≥ 60% | DB 操作、Service 层、RPC Mock      |
| E2E 测试        | 本地 Hardhat/Ganache | 核心流程 | 完整归集流程、错误恢复、风控触发      |
| 性能测试        | k6 / Artillery   | -          | API 吞吐量、扫描并发极限              |

### 13.2 关键测试用例

```
1. 账户导入
   - ✅ 有效助记词导入成功，地址派生正确
   - ✅ 无效助记词被拒绝（词表校验失败）
   - ✅ 重复私钥导入返回已存在错误

2. 余额扫描
   - ✅ ETH 原生币余额正确查询
   - ✅ ERC-20 余额正确查询（Multicall）
   - ✅ RPC 超时后自动切换备用节点
   - ✅ 余额为 0 时不触发归集

3. 余额归集
   - ✅ 发现余额后 ≤ 5s 触发归集
   - ✅ Gas 估算正确，净归集金额 = 余额 - Gas 费
   - ✅ 归集金额小于阈值时跳过（防 dust）
   - ✅ 归集成功后数据库记录更新

4. 风控系统
   - ✅ 连续 5 次失败后账户评分降低并状态降级
   - ✅ 状态为 SUSPENDED 的账户不参与扫描队列
   - ✅ 人工恢复后账户重新加入队列

5. 安全
   - ✅ 私钥使用后内存被清零
   - ✅ 日志中无明文私钥输出
   - ✅ API 未授权请求返回 401
```

---

## 14. 扩展规划

### 14.1 短期规划（v1.1）

- [ ] 支持 Solana（SPL Token）
- [ ] 支持 ERC-721/ERC-1155 NFT 检测（不归集，仅告警）
- [ ] 归集地址支持多签（Safe/Gnosis）
- [ ] Web Dashboard（配合 API 实现）

### 14.2 中期规划（v1.5）

- [ ] 支持 TON 链
- [ ] 跨链归集：将不同链资产桥接到同一链后归集
- [ ] 实时流式 Webhook（SSE / WebSocket）
- [ ] 账户批量导入（CSV/JSON 文件）
- [ ] Gas 价格预测（避免高峰期归集）

### 14.3 长期规划（v2.0）

- [ ] 插件系统：自定义链适配器（SDK）
- [ ] 多租户支持：隔离不同业务方的账户与配置
- [ ] 智能归集策略：根据 Gas 费波动择机归集
- [ ] ZK-Proof 私钥有效性验证（不暴露密钥证明其有效）

---

## 15. 附录

### 15.1 技术栈汇总

| 类别           | 选型                                          |
| -------------- | --------------------------------------------- |
| 语言           | TypeScript 5.x + Node.js 20+                 |
| CLI 框架       | Commander.js                                  |
| HTTP 框架      | Fastify                                       |
| ORM            | Drizzle ORM                                   |
| 数据库         | PostgreSQL 16 / SQLite                        |
| 任务队列       | BullMQ（Redis）/ node-cron（轻量）            |
| EVM 交互       | ethers.js v6                                  |
| BTC 交互       | bitcoinjs-lib + Electrum API                  |
| 加密           | Node.js 内置 `crypto` 模块（AES-256-GCM）    |
| 日志           | pino                                          |
| 测试           | Vitest + testcontainers                       |
| 容器           | Docker + Docker Compose                       |
| Metrics        | prom-client（Prometheus）                     |

### 15.2 依赖包清单（核心）

```json
{
  "dependencies": {
    "commander": "^12.0.0",
    "fastify": "^4.0.0",
    "drizzle-orm": "^0.30.0",
    "bullmq": "^5.0.0",
    "ethers": "^6.0.0",
    "bitcoinjs-lib": "^6.0.0",
    "bip39": "^3.1.0",
    "pino": "^9.0.0",
    "prom-client": "^15.0.0",
    "p-limit": "^5.0.0",
    "p-queue": "^8.0.0",
    "node-cron": "^3.0.0",
    "zod": "^3.0.0"
  }
}
```

### 15.3 参考规范

- [BIP-39 助记词规范](https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki)
- [BIP-44 HD 钱包派生路径](https://github.com/bitcoin/bips/blob/master/bip-0044.mediawiki)
- [EIP-1559 Gas 机制](https://eips.ethereum.org/EIPS/eip-1559)
- [Multicall3 合约](https://www.multicall3.com/)
- [ERC-20 Token 标准](https://eips.ethereum.org/EIPS/eip-20)

---

*文档结束 — Blockchain Sweeper System Design v1.0.0*
