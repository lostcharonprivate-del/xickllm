import { DatabaseSync } from 'node:sqlite';

import type { SqlDb, SqlValue } from '@/lib/db/types';

export interface NodeDbOptions {
  /**
   * Run reads the way expo-sqlite does on device: the first row is stepped, then other calls get
   * a turn before the rest are read and the statement is finalized. A SELECT holds a read
   * transaction across those turns, so a checkpoint that lands in one fails with SQLITE_LOCKED.
   */
  stepwise?: boolean;
}

const turn = () => new Promise<void>((r) => setImmediate(r));

/** node:sqlite behind the same async interface expo-sqlite provides on device. */
export function openNodeDb(
  path = ':memory:',
  opts: NodeDbOptions = {},
): SqlDb & {
  close(): void;
  /** Steps one row of `source` on this connection and leaves the statement open until released. */
  holdRead(source: string): () => void;
  /** With `stepwise`: the next read matching `pattern` stops after its first row until released. */
  pauseRead(pattern: RegExp): () => void;
} {
  const db = new DatabaseSync(path);
  const execAsync = async (source: string) => {
    db.exec(source);
  };
  const pauses: { pattern: RegExp; until: Promise<void> }[] = [];
  const maybePause = async (source: string) => {
    const i = pauses.findIndex((p) => p.pattern.test(source));
    if (i >= 0) await pauses.splice(i, 1)[0]!.until;
  };
  return {
    execAsync,
    async runAsync(source, params: SqlValue[]) {
      const r = db.prepare(source).run(...params);
      return { changes: Number(r.changes) };
    },
    async getAllAsync<T>(source: string, params: SqlValue[]) {
      if (!opts.stepwise) return db.prepare(source).all(...params) as T[];
      const rows = db.prepare(source).iterate(...params);
      const out: T[] = [];
      let r = rows.next();
      await turn();
      await maybePause(source);
      for (; !r.done; r = rows.next()) out.push(r.value as T);
      await turn();
      return out;
    },
    async getFirstAsync<T>(source: string, params: SqlValue[]) {
      if (!opts.stepwise) return (db.prepare(source).get(...params) as T | undefined) ?? null;
      const rows = db.prepare(source).iterate(...params);
      const r = rows.next();
      await turn();
      await maybePause(source);
      rows.return?.();
      return r.done ? null : (r.value as T);
    },
    // Same as expo-sqlite's: a plain, non-exclusive BEGIN/COMMIT on the shared connection, so
    // overlapping transactions fail here exactly as they do on device.
    async withTransactionAsync(task) {
      try {
        await execAsync('BEGIN');
        await task();
        await execAsync('COMMIT');
      } catch (e) {
        try {
          await execAsync('ROLLBACK');
        } catch {
          // already rolled back
        }
        throw e;
      }
    },
    holdRead(source) {
      const rows = db.prepare(source).iterate();
      rows.next();
      return () => void rows.return?.();
    },
    pauseRead(pattern) {
      let release!: () => void;
      pauses.push({ pattern, until: new Promise<void>((r) => (release = r)) });
      return release;
    },
    close() {
      db.close();
    },
  };
}
