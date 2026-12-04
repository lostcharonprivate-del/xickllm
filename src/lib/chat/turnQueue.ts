/**
 * Strict FIFO per conversation.
 *
 * Messages sent while a reply is still streaming wait their turn: turn N+1 starts only after
 * turn N has fully finished (or failed) and its reply is persisted, so the stored order is always
 * user₁ assistant₁ user₂ assistant₂ — never interleaved, whatever the timing of taps and network.
 * Different conversations don't block each other.
 */
export class TurnQueue {
  private tails = new Map<string, Promise<void>>();
  private pending = new Map<string, number>();

  enqueue(key: string, job: () => Promise<void>): Promise<void> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    this.pending.set(key, (this.pending.get(key) ?? 0) + 1);
    const run = prev.then(job).finally(() => {
      const left = (this.pending.get(key) ?? 1) - 1;
      if (left <= 0) {
        this.pending.delete(key);
        if (this.tails.get(key) === tail) this.tails.delete(key);
      } else {
        this.pending.set(key, left);
      }
    });
    // A failed turn must not wedge the queue.
    const tail = run.catch(() => undefined);
    this.tails.set(key, tail);
    return run;
  }

  /** Jobs queued or running for this key. */
  size(key: string): number {
    return this.pending.get(key) ?? 0;
  }
}

/** Serialises access to a single resource (the one on-device inference context). */
export class Mutex {
  private tail: Promise<void> = Promise.resolve();

  async run<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((r) => (release = r));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

/**
 * Bridges a callback-based producer (llama.rn's token callback) to an AsyncIterable, preserving
 * push order exactly.
 */
export function createAsyncQueue<T>() {
  const items: T[] = [];
  const waiters: { resolve: (r: IteratorResult<T>) => void; reject: (e: unknown) => void }[] = [];
  let done = false;
  let failure: unknown = null;

  return {
    push(item: T) {
      if (done) return;
      const w = waiters.shift();
      if (w) w.resolve({ value: item, done: false });
      else items.push(item);
    },
    end() {
      done = true;
      for (const w of waiters.splice(0)) w.resolve({ value: undefined, done: true });
    },
    fail(err: unknown) {
      done = true;
      failure = err;
      for (const w of waiters.splice(0)) w.reject(err);
    },
    iterable: {
      [Symbol.asyncIterator](): AsyncIterator<T> {
        return {
          next(): Promise<IteratorResult<T>> {
            if (items.length > 0) return Promise.resolve({ value: items.shift()!, done: false });
            if (failure) return Promise.reject(failure);
            if (done) return Promise.resolve({ value: undefined, done: true });
            return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
          },
        };
      },
    } as AsyncIterable<T>,
  };
}
