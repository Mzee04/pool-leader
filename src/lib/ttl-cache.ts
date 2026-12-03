/** Small TTL cache that drops expired rows on read and evicts the oldest past `max`. */
export class TtlCache<T> {
  private entries = new Map<string, { expires: number; value: T }>();

  constructor(private readonly max: number) {}

  get(key: string, now: number): T | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (hit.expires <= now) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.value;
  }

  set(key: string, value: T, expires: number): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, { expires, value });
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}
