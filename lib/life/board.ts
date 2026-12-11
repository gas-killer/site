// 64x64 board packed as uint256[16]: cell (x,y) is bit y*64+x, living in word idx>>8 at bit idx&255.

export const SIZE = 64;

export type Cells = Uint8Array; // SIZE*SIZE, 1 = alive

export function unpack(words: readonly bigint[]): Cells {
  const cells = new Uint8Array(SIZE * SIZE);
  for (let idx = 0; idx < SIZE * SIZE; idx++) {
    cells[idx] = Number((words[idx >> 8] >> BigInt(idx & 255)) & 1n);
  }
  return cells;
}

export function population(cells: Cells): number {
  let n = 0;
  for (const c of cells) n += c;
  return n;
}
