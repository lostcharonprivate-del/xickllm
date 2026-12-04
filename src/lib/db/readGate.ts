/** Runs `fn` after `ms`; returns a function that cancels it. */
export type Later = (fn: () => void, ms: number) => () => void;

export const realLater: Later = (fn, ms) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

/**
 * expo-sqlite runs a query as several native calls on the app's one connection, from a concurrent
 * queue, and a SELECT holds a read transaction from its first row until it is finalized. SQLite
 * won't checkpoint or VACUUM a connection that is mid-read: it fails with SQLITE_LOCKED ("database
 * table is locked") or "cannot VACUUM - SQL statements in progress".
 *
 * Reads go through `read` and run concurrently as before. Maintenance goes through `exclusive`,
 * which waits for the reads in flight and holds new ones back while it runs, so a steady stream of
 * reads can't keep it waiting.
 */
export class ReadGate {
  private active = 0;
  private onDrained: (() => void) | null = null;
  private held: Promise<void> | null = null;

  constructor(private readonly later: Later = realLater) {}

  async read<T>(task: () => Promise<T>): Promise<T> {
    while (this.held) await this.held;
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      if (this.active === 0) this.onDrained?.();
    }
  }

  /**
   * Runs `task` with no read in flight. If reads are still in flight after `drainTimeoutMs`, it
   * returns `{ ran: false }` without running `task`, so a read that never ends can't stall the
   * reads queued behind it for longer than that. Calls must not overlap; the repo makes them
   * under its write lock.
   */
  async exclusive<T>(task: () => Promise<T>, drainTimeoutMs: number): Promise<{ ran: true; value: T } | { ran: false }> {
    if (this.held) throw new Error('ReadGate.exclusive calls must not overlap');
    let release!: () => void;
    this.held = new Promise<void>((r) => (release = r));
    try {
      if (this.active > 0) {
        const drained = await new Promise<boolean>((resolve) => {
          const cancel = this.later(() => resolve(false), drainTimeoutMs);
          this.onDrained = () => {
            cancel();
            resolve(true);
          };
        });
        this.onDrained = null;
        if (!drained) return { ran: false };
      }
      return { ran: true, value: await task() };
    } finally {
      this.held = null;
      release();
    }
  }
}
