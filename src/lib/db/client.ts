import { uuid } from 'expo';
import { openDatabaseAsync } from 'expo-sqlite';

import { migrate } from './migrations';
import { createRepo, type Repo } from './repo';
import type { SqlDb } from './types';

let repoPromise: Promise<Repo> | null = null;

/**
 * Opens the database, runs migrations, recovers replies cut off by a previous app kill, and
 * finishes a delete's checkpoint that hadn't completed when the app last closed.
 */
export function getRepo(): Promise<Repo> {
  repoPromise ??= (async () => {
    const db = await openDatabaseAsync('app.db');
    const sql = db as unknown as SqlDb;
    await migrate(sql);
    const repo = createRepo(sql, { newId: () => uuid.v4(), now: () => Date.now() });
    await repo.recoverInterrupted();
    await repo.checkpoint();
    return repo;
  })();
  return repoPromise;
}
