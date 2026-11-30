/** Cache mémoire simple avec durée de vie */
export class TtlCache {
  constructor(ttlMs) {
    this.ttl = ttlMs;
    this.map = new Map();
  }
  get(key) {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (Date.now() > hit.exp) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }
  set(key, value, ttl = this.ttl) {
    this.map.set(key, { value, exp: Date.now() + ttl });
    return value;
  }
  async wrap(key, fn, ttl) {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    // on met la promesse en cache pour dédoublonner les appels simultanés
    const p = fn().catch((e) => {
      this.map.delete(key);
      throw e;
    });
    this.set(key, p, ttl);
    return p;
  }
  clear() {
    this.map.clear();
  }
}
