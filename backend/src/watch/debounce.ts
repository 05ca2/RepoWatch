export class Debounce {
  private timers = new Map<string, NodeJS.Timeout>();
  constructor(private readonly delayMs = 200) {}
  run(key: string, callback: () => void): void {
    const old = this.timers.get(key);
    if (old) clearTimeout(old);
    const timer = setTimeout(() => { this.timers.delete(key); callback(); }, this.delayMs);
    this.timers.set(key, timer);
  }
  cancel(key: string): void {
    const timer = this.timers.get(key);
    if (timer) clearTimeout(timer);
    this.timers.delete(key);
  }
  clear(): void { for (const timer of this.timers.values()) clearTimeout(timer); this.timers.clear(); }
  get pending(): number { return this.timers.size; }
}
