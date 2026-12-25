/** Work that goes on side by side. A lane continues at once while it finds something to do, and rests only when there is nothing. */
export class Lanes {
  private stopping = false;
  private readonly sleeping = new Set<() => void>();
  private readonly running: Array<Promise<void>> = [];
  constructor(private readonly restMs: number, private readonly onError: (lane: string, error: unknown) => void) {}

  /** `work` answers true when it did something. A lane that fails rests too, so a database that is down is not hammered. */
  open(name: string, work: () => Promise<boolean>): void {
    this.running.push((async () => {
      while (!this.stopping) {
        const found = await work().catch((error) => { this.onError(name, error); return false; });
        if (!found && !this.stopping) await this.rest();
      }
    })());
  }
  private rest(): Promise<void> {
    return new Promise((resolve) => {
      const wake = () => { clearTimeout(timer); this.sleeping.delete(wake); resolve(); };
      const timer = setTimeout(wake, this.restMs);
      this.sleeping.add(wake);
    });
  }
  /** Takes nothing new and waits for what is being done, but not longer than `graceMs`. */
  async close(graceMs: number): Promise<void> {
    this.stopping = true;
    for (const wake of [...this.sleeping]) wake();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([Promise.all(this.running), new Promise<void>((resolve) => { timer = setTimeout(resolve, graceMs); })]);
    clearTimeout(timer);
  }
}
