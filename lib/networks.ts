export type Network = {
  id: string
  // EIP-155 chain id; the analyzer replays callees with it (CHAINID).
  chainId: bigint
  name: string
  explorer: string
  nativeSymbol: string
  // First block under Glamsterdam, which the analyzer's EVM predates; unset until the network schedules it.
  glamsterdamBlock?: bigint
}

export const NETWORKS: Network[] = [
  { id: "ethereum", chainId: 1n, name: "Ethereum", explorer: "https://etherscan.io", nativeSymbol: "ETH" },
  {
    id: "sepolia",
    chainId: 11_155_111n,
    name: "Sepolia",
    explorer: "https://sepolia.etherscan.io",
    nativeSymbol: "SepoliaETH",
    glamsterdamBlock: 11_856_337n,
  },
]

export function ranUnderGlamsterdam(network: Network | undefined, blockNumber: string): boolean {
  return network?.glamsterdamBlock !== undefined && BigInt(blockNumber) >= network.glamsterdamBlock
}
