/**
 * Split detection on the pin triangle.
 *
 * Bowling calls a leave a *split* when the headpin is down, at least two
 * pins remain, and the standing pins are not all contiguous — separated by
 * gaps, they can no longer be knocked down by a single ball path striking
 * one pin. We check graph connectivity among remaining pins on the standard
 * triangle; headpin down + disconnected remaining components ⇒ split.
 */

// Standard pin numbering; edges join adjacent pins in the triangle.
const PIN_ADJACENCY: readonly (readonly number[])[] = [
  /* 1 */ [2, 3],
  /* 2 */ [1, 4, 5],
  /* 3 */ [1, 5, 6],
  /* 4 */ [2, 7, 8],
  /* 5 */ [2, 3, 8, 9],
  /* 6 */ [3, 9, 10],
  /* 7 */ [4, 8],
  /* 8 */ [4, 5, 7, 9],
  /* 9 */ [5, 6, 8, 10],
  /* 10 */ [6, 9],
];

/** `standing` per pin in traditional numbering order; true = still standing. */
export function isSplit(standing: readonly boolean[]): boolean {
  if (standing.length < 10) return false;
  if (standing[0]!) return false; // headpin still standing
  const remaining = standing
    .map((up, index) => (up ? index + 1 : 0))
    .filter((n) => n > 0);
  if (remaining.length < 2) return false;

  // Count connected components among remaining pins.
  const remainingSet = new Set(remaining);
  const seen = new Set<number>();
  let components = 0;
  for (const start of remaining) {
    if (seen.has(start)) continue;
    components += 1;
    const stack = [start];
    seen.add(start);
    while (stack.length > 0) {
      const node = stack.pop()!;
      for (const neighbor of PIN_ADJACENCY[node - 1]!) {
        if (!remainingSet.has(neighbor) || seen.has(neighbor)) continue;
        seen.add(neighbor);
        stack.push(neighbor);
      }
    }
  }
  return components > 1;
}
