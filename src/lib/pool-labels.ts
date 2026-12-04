type NamedPool = { address: string; dexLabel: string; name: string };

/**
 * Full display name of every pool of one token, unique across the WHOLE set (analysed and omitted pools alike):
 * "Meteora · SOL / USDC", and "Meteora · SOL / USDC (5rCf…)" wherever two pools share that text. Two different pools
 * must never read the same, and identical-looking text must never be collapsed into one.
 */
export function poolDisplayNames(pools: NamedPool[]): Map<string, string> {
  const base = (pool: NamedPool) => `${pool.dexLabel} · ${pool.name}`;
  const counts = new Map<string, number>();
  for (const pool of pools) counts.set(base(pool), (counts.get(base(pool)) ?? 0) + 1);
  const names = new Map<string, string>();
  const used = new Set<string>();
  for (const pool of pools) {
    let label = base(pool);
    if ((counts.get(label) ?? 0) > 1) {
      for (let width = 4; width <= pool.address.length; width += 2) {
        label = `${base(pool)} (${pool.address.slice(0, width)}…)`;
        if (!used.has(label)) break;
      }
    }
    used.add(label);
    names.set(pool.address, label);
  }
  return names;
}
