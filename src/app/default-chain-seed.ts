import { getEnv } from "../config/env.js";
import {
  SCAN_SCHEDULER_ID,
  SchedulerStateService,
} from "../core/scheduler/scheduler-state-service.js";
import type { AppContext } from "./context.js";
import type { CreateAlertChannelInput } from "../core/alert/alert-service.js";
import type { AddChainInput } from "../core/chain/chain-service.js";
import type { AddTokenInput } from "../core/token/token-service.js";

interface ChainSeedPreset {
  chain: AddChainInput;
  tokens: AddTokenInput[];
}

interface SeedDependencies {
  schedulerStateService?: Pick<
    SchedulerStateService,
    "getConfig" | "upsertConfig"
  >;
}

const DEFAULT_EVM_COLLECTOR = "0x55f9EE9A4D8f1a3614D9169121c538e15cD8b43a";
const DEFAULT_UTXO_COLLECTOR = "1BitcoinEaterAddressDontSendf59kuE";
const DEFAULT_SOLANA_COLLECTOR = "11111111111111111111111111111111";
const DEFAULT_TON_COLLECTOR =
  "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c";
const DEFAULT_SUI_COLLECTOR =
  "0x0000000000000000000000000000000000000000000000000000000000000001";
const DEFAULT_TRON_COLLECTOR = "TSvNertptFp25jxtHdq6bUTyNUt3WBxLKg";

const PRESETS: ChainSeedPreset[] = [
  {
    chain: {
      id: "ethereum-mainnet",
      name: "Ethereum Mainnet",
      chainType: "evm",
      chainId: 1,
      nativeSymbol: "ETH",
      rpcEndpoints: [{ url: "https://test-rpc.epochrwa.com" }],
      explorerUrl: "https://etherscan.io",
      collectorAddress: DEFAULT_EVM_COLLECTOR,
      confirmations: 12,
      enabled: false,
    },
    tokens: [
      {
        id: "ethereum-mainnet-native",
        chainId: "ethereum-mainnet",
        symbol: "ETH",
        name: "Ether",
        tokenType: "native",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "ethereum-mainnet-usdt",
        chainId: "ethereum-mainnet",
        symbol: "USDT",
        name: "Tether USD",
        tokenType: "erc20",
        contractAddress: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
        decimals: 6,
        minSweepAmount: "0",
        enabled: false,
      },
      {
        id: "ethereum-mainnet-usdc",
        chainId: "ethereum-mainnet",
        symbol: "USDC",
        name: "USD Coin",
        tokenType: "erc20",
        contractAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        decimals: 6,
        minSweepAmount: "0",
        enabled: false,
      },
    ],
  },
  {
    chain: {
      id: "optimism",
      name: "Optimism",
      chainType: "evm",
      chainId: 10,
      nativeSymbol: "ETH",
      rpcEndpoints: [{ url: "https://mainnet.optimism.io" }],
      explorerUrl: "https://optimistic.etherscan.io",
      collectorAddress: DEFAULT_EVM_COLLECTOR,
      confirmations: 6,
      enabled: false,
    },
    tokens: [
      {
        id: "optimism-native",
        chainId: "optimism",
        symbol: "ETH",
        name: "Ether",
        tokenType: "native",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "optimism-usdt",
        chainId: "optimism",
        symbol: "USDT",
        name: "Tether USD",
        tokenType: "erc20",
        contractAddress: "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58",
        decimals: 6,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "optimism-usdc",
        chainId: "optimism",
        symbol: "USDC",
        name: "USD Coin",
        tokenType: "erc20",
        contractAddress: "0x0b2C639c533813f4Aa9D7837CaF62653d097fF85",
        decimals: 6,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "arbitrum-one",
      name: "Arbitrum One",
      chainType: "evm",
      chainId: 42161,
      nativeSymbol: "ETH",
      rpcEndpoints: [{ url: "https://arb1.arbitrum.io/rpc" }],
      explorerUrl: "https://arbiscan.io",
      collectorAddress: DEFAULT_EVM_COLLECTOR,
      confirmations: 6,
      enabled: false,
    },
    tokens: [
      {
        id: "arbitrum-one-native",
        chainId: "arbitrum-one",
        symbol: "ETH",
        name: "Ether",
        tokenType: "native",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "arbitrum-one-usdt",
        chainId: "arbitrum-one",
        symbol: "USDT",
        name: "Tether USD",
        tokenType: "erc20",
        contractAddress: "0xFd086bC7CD5C481DCC9C85ebe478A1C0b69FCbb9",
        decimals: 6,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "arbitrum-one-usdc",
        chainId: "arbitrum-one",
        symbol: "USDC",
        name: "USD Coin",
        tokenType: "erc20",
        contractAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
        decimals: 6,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "base",
      name: "Base",
      chainType: "evm",
      chainId: 8453,
      nativeSymbol: "ETH",
      rpcEndpoints: [{ url: "https://mainnet.base.org" }],
      explorerUrl: "https://basescan.org",
      collectorAddress: DEFAULT_EVM_COLLECTOR,
      confirmations: 6,
      enabled: false,
    },
    tokens: [
      {
        id: "base-native",
        chainId: "base",
        symbol: "ETH",
        name: "Ether",
        tokenType: "native",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "base-usdc",
        chainId: "base",
        symbol: "USDC",
        name: "USD Coin",
        tokenType: "erc20",
        contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        decimals: 6,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "polygon",
      name: "Polygon PoS",
      chainType: "evm",
      chainId: 137,
      nativeSymbol: "POL",
      rpcEndpoints: [{ url: "https://polygon-rpc.com" }],
      explorerUrl: "https://polygonscan.com",
      collectorAddress: DEFAULT_EVM_COLLECTOR,
      confirmations: 24,
      enabled: false,
    },
    tokens: [
      {
        id: "polygon-native",
        chainId: "polygon",
        symbol: "POL",
        name: "Polygon",
        tokenType: "native",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "polygon-usdt",
        chainId: "polygon",
        symbol: "USDT",
        name: "Tether USD",
        tokenType: "erc20",
        contractAddress: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F",
        decimals: 6,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "polygon-usdc",
        chainId: "polygon",
        symbol: "USDC",
        name: "USD Coin",
        tokenType: "erc20",
        contractAddress: "0x3c499c542cEF5E3811e1192ce70d8cc03d5c3359",
        decimals: 6,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "bnb-chain",
      name: "BNB Chain",
      chainType: "evm",
      chainId: 56,
      nativeSymbol: "BNB",
      rpcEndpoints: [{ url: "https://bsc-dataseed.binance.org" }],
      explorerUrl: "https://bscscan.com",
      collectorAddress: DEFAULT_EVM_COLLECTOR,
      confirmations: 12,
      enabled: false,
    },
    tokens: [
      {
        id: "bnb-chain-native",
        chainId: "bnb-chain",
        symbol: "BNB",
        name: "BNB",
        tokenType: "native",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "bnb-chain-usdt",
        chainId: "bnb-chain",
        symbol: "USDT",
        name: "Tether USD",
        tokenType: "bep20",
        contractAddress: "0x55d398326f99059fF775485246999027B3197955",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "bnb-chain-usdc",
        chainId: "bnb-chain",
        symbol: "USDC",
        name: "USD Coin",
        tokenType: "bep20",
        contractAddress: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "avalanche-c",
      name: "Avalanche C-Chain",
      chainType: "evm",
      chainId: 43114,
      nativeSymbol: "AVAX",
      rpcEndpoints: [{ url: "https://api.avax.network/ext/bc/C/rpc" }],
      explorerUrl: "https://snowtrace.io",
      collectorAddress: DEFAULT_EVM_COLLECTOR,
      confirmations: 3,
      enabled: false,
    },
    tokens: [
      {
        id: "avalanche-c-native",
        chainId: "avalanche-c",
        symbol: "AVAX",
        name: "Avalanche",
        tokenType: "native",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "avalanche-c-usdt",
        chainId: "avalanche-c",
        symbol: "USDT",
        name: "Tether USD",
        tokenType: "erc20",
        contractAddress: "0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7",
        decimals: 6,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "avalanche-c-usdc",
        chainId: "avalanche-c",
        symbol: "USDC",
        name: "USD Coin",
        tokenType: "erc20",
        contractAddress: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
        decimals: 6,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "blast",
      name: "Blast",
      chainType: "evm",
      chainId: 81457,
      nativeSymbol: "ETH",
      rpcEndpoints: [{ url: "https://rpc.blast.io" }],
      explorerUrl: "https://blastscan.io",
      collectorAddress: DEFAULT_EVM_COLLECTOR,
      confirmations: 6,
      enabled: false,
    },
    tokens: [
      {
        id: "blast-native",
        chainId: "blast",
        symbol: "ETH",
        name: "Ether",
        tokenType: "native",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "gnosis",
      name: "Gnosis",
      chainType: "evm",
      chainId: 100,
      nativeSymbol: "xDAI",
      rpcEndpoints: [{ url: "https://rpc.gnosischain.com" }],
      explorerUrl: "https://gnosisscan.io",
      collectorAddress: DEFAULT_EVM_COLLECTOR,
      confirmations: 6,
      enabled: false,
    },
    tokens: [
      {
        id: "gnosis-native",
        chainId: "gnosis",
        symbol: "xDAI",
        name: "xDAI",
        tokenType: "native",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "hyper-evm",
      name: "HyperEVM",
      chainType: "evm",
      chainId: 999,
      nativeSymbol: "HYPE",
      rpcEndpoints: [{ url: "https://rpc.hyperliquid.xyz/evm" }],
      explorerUrl: "https://explorer.hyperliquid.xyz",
      collectorAddress: DEFAULT_EVM_COLLECTOR,
      confirmations: 6,
      enabled: false,
    },
    tokens: [
      {
        id: "hyper-evm-native",
        chainId: "hyper-evm",
        symbol: "HYPE",
        name: "HYPE",
        tokenType: "native",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "monad",
      name: "Monad",
      chainType: "evm",
      chainId: 10143,
      nativeSymbol: "MON",
      rpcEndpoints: [{ url: "https://testnet-rpc.monad.xyz" }],
      explorerUrl: "https://testnet-explorer.monad.xyz",
      collectorAddress: DEFAULT_EVM_COLLECTOR,
      confirmations: 6,
      enabled: false,
    },
    tokens: [
      {
        id: "monad-native",
        chainId: "monad",
        symbol: "MON",
        name: "Monad",
        tokenType: "native",
        decimals: 18,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "bitcoin-mainnet",
      name: "Bitcoin Mainnet",
      chainType: "utxo",
      nativeSymbol: "BTC",
      nativeDecimals: 8,
      rpcEndpoints: [{ url: "https://mempool.space/api" }],
      explorerUrl: "https://mempool.space",
      collectorAddress: DEFAULT_UTXO_COLLECTOR,
      confirmations: 1,
      enabled: false,
    },
    tokens: [
      {
        id: "bitcoin-mainnet-native",
        chainId: "bitcoin-mainnet",
        symbol: "BTC",
        name: "Bitcoin",
        tokenType: "native",
        decimals: 8,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "solana-mainnet",
      name: "Solana Mainnet",
      chainType: "solana",
      nativeSymbol: "SOL",
      nativeDecimals: 9,
      rpcEndpoints: [{ url: "https://api.mainnet-beta.solana.com" }],
      explorerUrl: "https://solscan.io",
      collectorAddress: DEFAULT_SOLANA_COLLECTOR,
      confirmations: 1,
      enabled: false,
    },
    tokens: [
      {
        id: "solana-mainnet-native",
        chainId: "solana-mainnet",
        symbol: "SOL",
        name: "Solana",
        tokenType: "native",
        decimals: 9,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "solana-mainnet-usdc",
        chainId: "solana-mainnet",
        symbol: "USDC",
        name: "USD Coin",
        tokenType: "spl",
        contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        decimals: 6,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "solana-mainnet-usdt",
        chainId: "solana-mainnet",
        symbol: "USDT",
        name: "Tether USD",
        tokenType: "spl",
        contractAddress: "Es9vMFrzaCERmJfrF4H2fUAFmM1cBh73PvvrLpzjAU2f",
        decimals: 6,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "ton-mainnet",
      name: "TON Mainnet",
      chainType: "ton",
      nativeSymbol: "TON",
      nativeDecimals: 9,
      rpcEndpoints: [{ url: "https://toncenter.com/api/v2/jsonRPC" }],
      explorerUrl: "https://tonviewer.com",
      collectorAddress: DEFAULT_TON_COLLECTOR,
      confirmations: 1,
      enabled: false,
    },
    tokens: [
      {
        id: "ton-mainnet-native",
        chainId: "ton-mainnet",
        symbol: "TON",
        name: "Toncoin",
        tokenType: "native",
        decimals: 9,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
  {
    chain: {
      id: "tron-mainnet",
      name: "TRON Mainnet",
      chainType: "tron",
      nativeSymbol: "TRX",
      nativeDecimals: 6,
      rpcEndpoints: [{ url: "https://api.shasta.trongrid.io" }],
      explorerUrl: "https://tronscan.org",
      collectorAddress: DEFAULT_TRON_COLLECTOR,
      confirmations: 1,
      enabled: true,
    },
    tokens: [
      {
        id: "tron-mainnet-native",
        chainId: "tron-mainnet",
        symbol: "TRX",
        name: "TRON",
        tokenType: "native",
        decimals: 6,
        minSweepAmount: "0",
        enabled: true,
      },
      {
        id: "tron-mainnet-usdt",
        chainId: "tron-mainnet",
        symbol: "USDT",
        name: "Tether USD",
        tokenType: "trc20",
        contractAddress: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
        decimals: 6,
        minSweepAmount: "0",
        enabled: false,
      },
    ],
  },
  {
    chain: {
      id: "sui-mainnet",
      name: "Sui Mainnet",
      chainType: "sui",
      nativeSymbol: "SUI",
      nativeDecimals: 9,
      rpcEndpoints: [{ url: "https://fullnode.mainnet.sui.io:443" }],
      explorerUrl: "https://suivision.xyz",
      collectorAddress: DEFAULT_SUI_COLLECTOR,
      confirmations: 1,
      enabled: false,
    },
    tokens: [
      {
        id: "sui-mainnet-native",
        chainId: "sui-mainnet",
        symbol: "SUI",
        name: "Sui",
        tokenType: "native",
        decimals: 9,
        minSweepAmount: "0",
        enabled: true,
      },
    ],
  },
];

const ALERT_CHANNEL_PRESETS: CreateAlertChannelInput[] = [
  {
    name: "ops-webhook-critical",
    channelType: "webhook",
    config: {
      url: "https://example.invalid/webhook",
    },
    minSeverity: "critical",
    enabled: true,
  },
  {
    name: "ops-slack-warning",
    channelType: "slack",
    config: {
      url: "https://hooks.slack.com/services/REPLACE/ME",
    },
    minSeverity: "warning",
    enabled: true,
  },
  {
    name: "ops-telegram-critical",
    channelType: "telegram",
    config: {
      botToken: "REPLACE_TELEGRAM_BOT_TOKEN",
      chatId: "REPLACE_TELEGRAM_CHAT_ID",
    },
    minSeverity: "critical",
    enabled: true,
  },
  {
    name: "ops-email-critical",
    channelType: "email",
    config: {
      to: "ops@example.com",
    },
    minSeverity: "critical",
    enabled: true,
  },
];

export async function seedDefaultChains(
  appContext: AppContext,
  deps?: SeedDependencies,
): Promise<{
  chainsCreated: number;
  tokensCreated: number;
  schedulerConfigsCreated: number;
  alertChannelsCreated: number;
}> {
  let chainsCreated = 0;
  let tokensCreated = 0;

  for (const preset of PRESETS) {
    try {
      await appContext.chainService.getChainById(preset.chain.id);
    } catch {
      await appContext.chainService.addChain(preset.chain);
      chainsCreated += 1;
    }

    for (const token of preset.tokens) {
      try {
        await appContext.tokenService.getTokenById(token.id);
      } catch {
        await appContext.tokenService.addToken(token);
        tokensCreated += 1;
      }
    }
  }

  const schedulerStateService =
    deps?.schedulerStateService ?? new SchedulerStateService();
  const env = getEnv();
  const currentScheduler =
    await schedulerStateService.getConfig(SCAN_SCHEDULER_ID);

  let schedulerConfigsCreated = 0;
  if (!currentScheduler) {
    await schedulerStateService.upsertConfig({
      id: SCAN_SCHEDULER_ID,
      mode: "bullmq",
      enabled: true,
      intervalMs: env.DEFAULT_SCAN_INTERVAL_MS,
      autoSweep: true,
      startedAt: null,
    });
    schedulerConfigsCreated = 1;
  }

  const scheduler = (appContext as Partial<AppContext>).scanScheduler;
  if (scheduler?.start) {
    await scheduler.start({
      intervalMs: currentScheduler?.intervalMs ?? env.DEFAULT_SCAN_INTERVAL_MS,
      autoSweep: currentScheduler?.autoSweep ?? true,
    });
  }

  const existingChannels = await appContext.alertService.listChannels();
  const existingNames = new Set(existingChannels.map((item) => item.name));
  let alertChannelsCreated = 0;
  for (const channel of ALERT_CHANNEL_PRESETS) {
    if (existingNames.has(channel.name)) {
      continue;
    }

    await appContext.alertService.createChannel(channel);
    alertChannelsCreated += 1;
  }

  return {
    chainsCreated,
    tokensCreated,
    schedulerConfigsCreated,
    alertChannelsCreated,
  };
}
