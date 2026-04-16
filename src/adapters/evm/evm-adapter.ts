import { Contract, Interface, JsonRpcProvider } from "ethers";

const ERC20_ABI = [
  "function balanceOf(address owner) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
];

const MULTICALL3_ABI = [
  "function getEthBalance(address addr) view returns (uint256)",
  "function aggregate3(tuple(address target,bool allowFailure,bytes callData)[] calls) payable returns (tuple(bool success,bytes returnData)[] returnData)",
];

const MULTICALL3_ADDRESS = "0xcA11bde05977b3631167028862bE2a173976CA11";

export class EvmAdapter {
  private readonly providers = new Map<string, JsonRpcProvider>();

  getProvider(rpcUrl: string): JsonRpcProvider {
    const cached = this.providers.get(rpcUrl);
    if (cached) {
      return cached;
    }

    const provider = new JsonRpcProvider(rpcUrl);
    this.providers.set(rpcUrl, provider);
    return provider;
  }

  async getNativeBalance(rpcUrl: string, address: string): Promise<bigint> {
    const provider = this.getProvider(rpcUrl);
    return provider.getBalance(address);
  }

  async getErc20Balance(
    rpcUrl: string,
    tokenAddress: string,
    address: string,
  ): Promise<bigint> {
    const provider = this.getProvider(rpcUrl);
    const contract = new Contract(tokenAddress, ERC20_ABI, provider);
    const balanceOf = contract.getFunction("balanceOf");
    return balanceOf(address) as Promise<bigint>;
  }

  async getLatestBlockNumber(rpcUrl: string): Promise<number> {
    const provider = this.getProvider(rpcUrl);
    return provider.getBlockNumber();
  }

  async getNativeBalancesBatch(
    rpcUrl: string,
    addresses: string[],
  ): Promise<Map<string, bigint>> {
    const provider = this.getProvider(rpcUrl);
    const multicall = new Contract(
      MULTICALL3_ADDRESS,
      MULTICALL3_ABI,
      provider,
    );
    const aggregate3 = multicall.getFunction("aggregate3");
    const multicallInterface = new Interface(MULTICALL3_ABI);

    const calls = addresses.map((address) => ({
      target: MULTICALL3_ADDRESS,
      allowFailure: true,
      callData: multicallInterface.encodeFunctionData("getEthBalance", [
        address,
      ]),
    }));

    const response = (await aggregate3(calls)) as Array<{
      success: boolean;
      returnData: string;
    }>;
    const result = new Map<string, bigint>();

    for (let i = 0; i < addresses.length; i += 1) {
      const item = response[i];
      const address = addresses[i];
      if (!address) {
        continue;
      }

      if (!item || !item.success) {
        result.set(address, 0n);
        continue;
      }

      const decoded = multicallInterface.decodeFunctionResult(
        "getEthBalance",
        item.returnData,
      );
      result.set(address, decoded[0] as bigint);
    }

    return result;
  }

  async getErc20BalancesBatch(
    rpcUrl: string,
    tokenAddress: string,
    addresses: string[],
  ): Promise<Map<string, bigint>> {
    const provider = this.getProvider(rpcUrl);
    const multicall = new Contract(
      MULTICALL3_ADDRESS,
      MULTICALL3_ABI,
      provider,
    );
    const aggregate3 = multicall.getFunction("aggregate3");
    const erc20Interface = new Interface(ERC20_ABI);

    const calls = addresses.map((address) => ({
      target: tokenAddress,
      allowFailure: true,
      callData: erc20Interface.encodeFunctionData("balanceOf", [address]),
    }));

    const response = (await aggregate3(calls)) as Array<{
      success: boolean;
      returnData: string;
    }>;
    const result = new Map<string, bigint>();

    for (let i = 0; i < addresses.length; i += 1) {
      const item = response[i];
      const address = addresses[i];
      if (!address) {
        continue;
      }

      if (!item || !item.success) {
        result.set(address, 0n);
        continue;
      }

      const decoded = erc20Interface.decodeFunctionResult(
        "balanceOf",
        item.returnData,
      );
      result.set(address, decoded[0] as bigint);
    }

    return result;
  }
}
