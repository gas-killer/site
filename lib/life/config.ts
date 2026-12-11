// Values for the archived /life page. The board and its runs are in snapshot.json (scripts/snapshot-life.mjs).

export const LIFE_ADDRESS = "0x7AAcf40022C51505DcF855565a5828B2607677a1" as const;

export const ETHERSCAN = "https://sepolia.etherscan.io";

/** EIP-7825 (Fusaka): the most gas any single transaction may use. */
export const TX_GAS_CAP = 16_777_216;
/** Sepolia block gas limit at time of writing. */
export const BLOCK_GAS_LIMIT = 60_000_000;
/**
 * `step(n)` executed as a plain transaction, measured on a Sepolia fork (receipt gasUsed):
 * step(1) at generation 0, step(2) at generation 6 (run with the block gas limit lifted, since
 * it exceeds the per-transaction cap). Varies slightly with the number of live cells.
 */
export const NAIVE_GAS = { 1: 16_573_354, 2: 32_988_204 } as const;
export type Generations = keyof typeof NAIVE_GAS;
