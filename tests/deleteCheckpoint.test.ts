/**
 * The checkpoint after a delete, against a real SQLite file in WAL mode, with reads run the way
 * expo-sqlite runs them on device (see openNodeDb's `stepwise`). A delete that overlapped a read
 * used to throw "database table is locked" after the rows were already gone, and leave the
 * deleted chat's text in app.db-wal.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { migrate } from '@/lib/db/migrations';
import type { Later } from '@/lib/db/readGate';
import { CHECKPOINT_RETRY_MS, createRepo, type AssistantMeta, type Repo } from '@/lib/db/repo';
import type { SqlDb } from '@/lib/db/types';

import { openNodeDb } from './helpers/nodeSqlite';

const SECRET = 'xq-deleted-chat-7f3a91';
const meta: AssistantMeta = { target: 'cloud', providerKind: 'openai', endpointId: 'ep1', model: 'm', modelLabel: 'M', routeReason: 'test' };
const settle = () => new Promise<void>((r) => setTimeout(r, 20));

function manualClock() {
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const later: Later = (fn, ms) => {
    const t = { fn, ms, live: true };
    timers.push(t);
    return () => {
      t.live = false;
    };
  };
  return {
    later,
    pending: () => timers.filter((t) => t.live).map((t) => t.ms),
    fire: () => {
      const t = timers.find((x) => x.live);
      if (!t) throw new Error('nothing scheduled');
      t.live = false;
      t.fn();
    },
  };
}

async function open(path: string, later?: Later) {
  const db = openNodeDb(path, { stepwise: true });
  await migrate(db);
  return { db, repo: createRepo(db, { newId: randomUUID, now: () => Date.now(), later }) };
}

async function setup(later?: Later) {
  const path = join(mkdtempSync(join(tmpdir(), 'checkpoint-')), 'app.db');
  return { path, ...(await open(path, later)) };
}

const walBytes = (path: string) => {
  try {
    return statSync(`${path}-wal`).size;
  } catch {
    return 0;
  }
};

/** Whether the deleted chat's text is still anywhere on disk, in app.db or app.db-wal. */
const onDisk = (path: string, secret = SECRET) =>
  [path, `${path}-wal`].some((f) => {
    try {
      return readFileSync(f).includes(secret);
    } catch {
      return false;
    }
  });

/** A chat whose text is easy to find in the database files; the reply spills into overflow pages. */
async function secretChat(repo: Repo, secret = SECRET) {
  const conv = await repo.createConversation();
  const turn = await repo.beginTurn(conv.id, `${secret} question`, meta);
  await repo.finishAssistant(turn.assistant.id, { status: 'complete', content: `${secret} ${'answer '.repeat(1_000)}`, reasoning: null });
  return conv;
}

describe('the checkpoint after deleting a chat', () => {
  it('reproduces the device failure: SQLite refuses to checkpoint or VACUUM mid-read', async () => {
    const { db, repo } = await setup();
    await repo.createConversation();
    const release = db.holdRead('SELECT id FROM conversations');
    await expect(db.execAsync('PRAGMA wal_checkpoint(TRUNCATE)')).rejects.toThrow(/database table is locked/);
    await expect(db.execAsync('VACUUM')).rejects.toThrow(/SQL statements in progress/);
    release();
    await expect(db.getFirstAsync('PRAGMA wal_checkpoint(TRUNCATE)', [])).resolves.toMatchObject({ busy: 0 });
  });

  it('…which is what an ungated checkpoint hits when the Chats list is being read', async () => {
    const { db, repo } = await setup();
    await repo.createConversation();
    const reads = Array.from({ length: 6 }, () => repo.listConversations());
    await expect(db.execAsync('PRAGMA wal_checkpoint(TRUNCATE)')).rejects.toThrow(/database table is locked/);
    await Promise.all(reads);
  });

  it('deletes a chat while the list is being read, and leaves none of it in app.db or app.db-wal', async () => {
    const { repo, path } = await setup();
    await repo.createConversation(); // so the list reads have a row to hold open
    for (let round = 0; round < 10; round++) {
      const doomed = await secretChat(repo);
      expect(onDisk(path)).toBe(true);
      const reads = Array.from({ length: 6 }, () => repo.listConversations());
      await expect(repo.deleteConversation(doomed.id)).resolves.toBeUndefined();
      await expect(Promise.all(reads)).resolves.toHaveLength(6);
      expect(await repo.getConversation(doomed.id)).toBeNull();
      expect(walBytes(path)).toBe(0);
      expect(onDisk(path)).toBe(false);
    }
  });

  it('retries a checkpoint that a read outside the repo blocks; the delete still succeeds', async () => {
    const clock = manualClock();
    const { db, repo, path } = await setup(clock.later);
    await repo.createConversation();
    const doomed = await secretChat(repo);
    const release = db.holdRead('SELECT id FROM conversations'); // not through the repo, so the gate can't wait for it

    await expect(repo.deleteConversation(doomed.id)).resolves.toBeUndefined();
    expect(await repo.getConversation(doomed.id)).toBeNull();
    expect(onDisk(path)).toBe(true); // its old pages are still in app.db-wal
    expect(clock.pending()).toEqual([CHECKPOINT_RETRY_MS[0]]);

    clock.fire(); // still blocked: backs off
    await vi.waitFor(() => expect(clock.pending()).toEqual([CHECKPOINT_RETRY_MS[1]]));

    release();
    clock.fire();
    await vi.waitFor(() => expect(walBytes(path)).toBe(0));
    expect(clock.pending()).toEqual([]);
    expect(onDisk(path)).toBe(false);
  });

  it('stops retrying after the last delay, and the next launch finishes the checkpoint', async () => {
    const clock = manualClock();
    const { db, repo, path } = await setup(clock.later);
    await repo.createConversation();
    const doomed = await secretChat(repo);
    const release = db.holdRead('SELECT id FROM conversations');
    await repo.deleteConversation(doomed.id);
    for (const ms of CHECKPOINT_RETRY_MS) {
      await vi.waitFor(() => expect(clock.pending()).toEqual([ms]));
      clock.fire();
    }
    await settle();
    expect(clock.pending()).toEqual([]);
    expect(onDisk(path)).toBe(true);

    // The app closes with the checkpoint still owed, which drops its locks; the next launch opens anew.
    release();
    const relaunched = await open(path, clock.later);
    await expect(relaunched.repo.checkpoint()).resolves.toBe(true);
    expect(walBytes(path)).toBe(0);
    expect(onDisk(path)).toBe(false);
  });

  it('counts a checkpoint another connection holds up (busy = 1) as unfinished, and retries it', async () => {
    const clock = manualClock();
    const { repo, path } = await setup(clock.later);
    await repo.createConversation();
    const doomed = await secretChat(repo);
    const other = new DatabaseSync(path);
    const rows = other.prepare('SELECT id FROM conversations').iterate();
    rows.next(); // reading a snapshot from before the delete

    await repo.deleteConversation(doomed.id);
    expect(clock.pending()).toEqual([CHECKPOINT_RETRY_MS[0]]);
    expect(onDisk(path)).toBe(true);

    rows.return?.();
    clock.fire();
    await vi.waitFor(() => expect(walBytes(path)).toBe(0));
    expect(onDisk(path)).toBe(false);
    other.close();
  });

  it('deletes everything while the list is being read, then vacuums and empties the WAL', async () => {
    const { db, repo, path } = await setup();
    for (let i = 0; i < 5; i++) await secretChat(repo);
    const before = await db.getFirstAsync<{ page_count: number }>('PRAGMA page_count', []);
    const reads = Array.from({ length: 6 }, () => repo.listConversations());

    await expect(repo.deleteAll()).resolves.toBeUndefined();
    await expect(Promise.all(reads)).resolves.toHaveLength(6);
    expect(await repo.listConversations()).toEqual([]);
    expect(walBytes(path)).toBe(0);
    expect(onDisk(path)).toBe(false);
    // VACUUM ran: no free pages left, and the file shrank.
    expect(await db.getFirstAsync('PRAGMA freelist_count', [])).toEqual({ freelist_count: 0 });
    const after = await db.getFirstAsync<{ page_count: number }>('PRAGMA page_count', []);
    expect(after!.page_count).toBeLessThan(before!.page_count);
  });

  it('a VACUUM that couldn’t run is done by the retry', async () => {
    const clock = manualClock();
    const { db, repo, path } = await setup(clock.later);
    for (let i = 0; i < 3; i++) await secretChat(repo);
    const release = db.holdRead('SELECT id FROM conversations');
    await expect(repo.deleteAll()).resolves.toBeUndefined();
    expect(clock.pending()).toEqual([CHECKPOINT_RETRY_MS[0]]);

    release();
    // The next checkpoint (here an explicit one rather than the retry) also runs the owed VACUUM.
    await expect(repo.checkpoint()).resolves.toBe(true);
    expect(clock.pending()).toEqual([]);
    expect(await db.getFirstAsync('PRAGMA freelist_count', [])).toEqual({ freelist_count: 0 });
    expect(walBytes(path)).toBe(0);
    expect(onDisk(path)).toBe(false);
  });

  it('a retry left over from an earlier delete doesn’t cancel or end a newer delete’s retries', async () => {
    const clock = manualClock();
    const { db, repo, path } = await setup(clock.later);
    await repo.createConversation();
    const a = await secretChat(repo, 'xq-chat-a-51c2');
    const b = await secretChat(repo, 'xq-chat-b-93d7');
    const unblock = db.holdRead('SELECT id FROM conversations'); // every checkpoint fails for now
    await repo.deleteConversation(a.id);
    expect(clock.pending()).toEqual([CHECKPOINT_RETRY_MS[0]]);
    clock.fire();
    await vi.waitFor(() => expect(clock.pending()).toEqual([CHECKPOINT_RETRY_MS[1]]));
    clock.fire();
    await vi.waitFor(() => expect(clock.pending()).toEqual([CHECKPOINT_RETRY_MS[2]]));

    // B is deleted while a list read is in flight, so its upkeep waits for that read...
    const resume = db.pauseRead(/FROM conversations c/);
    const list = repo.listConversations();
    await settle();
    const deleting = repo.deleteConversation(b.id);
    await settle();
    // ...and A's last retry fires meanwhile, queuing behind it.
    clock.fire();
    resume();
    await Promise.all([deleting, list]);
    await settle();
    expect(clock.pending()).toEqual([CHECKPOINT_RETRY_MS[0]]); // B's own retry survived the stale run

    unblock();
    clock.fire();
    await vi.waitFor(() => expect(walBytes(path)).toBe(0));
    expect(onDisk(path, 'xq-chat-a-51c2') || onDisk(path, 'xq-chat-b-93d7')).toBe(false);
  });

  it('runs an owed VACUUM once, even if its retry fires while another run is doing it', async () => {
    const clock = manualClock();
    const path = join(mkdtempSync(join(tmpdir(), 'checkpoint-')), 'app.db');
    const db = openNodeDb(path, { stepwise: true });
    await migrate(db);
    let vacuums = 0;
    const counted: SqlDb = {
      ...db,
      execAsync: async (source) => {
        if (/VACUUM/.test(source)) vacuums++;
        await db.execAsync(source);
      },
    };
    const repo = createRepo(counted, { newId: randomUUID, now: () => Date.now(), later: clock.later });
    for (let i = 0; i < 3; i++) await secretChat(repo);
    const unblock = db.holdRead('SELECT id FROM conversations');
    await repo.deleteAll(); // the VACUUM can't run yet, so it's owed
    expect(clock.pending()).toEqual([CHECKPOINT_RETRY_MS[0]]);
    unblock();
    vacuums = 0;

    const resume = db.pauseRead(/FROM conversations c/);
    const list = repo.listConversations();
    await settle();
    const ck = repo.checkpoint(); // does the owed VACUUM once the read is done
    await settle();
    clock.fire(); // the retry fires meanwhile and queues behind it
    resume();
    await expect(ck).resolves.toBe(true);
    await list;
    await settle();
    expect(vacuums).toBe(1);
    expect(clock.pending()).toEqual([]);
    expect(onDisk(path)).toBe(false);
  });

  it('after a VACUUM whose checkpoint was held up, the retry only checkpoints', async () => {
    const clock = manualClock();
    const path = join(mkdtempSync(join(tmpdir(), 'checkpoint-')), 'app.db');
    const db = openNodeDb(path, { stepwise: true });
    await migrate(db);
    let vacuums = 0;
    const counted: SqlDb = {
      ...db,
      execAsync: async (source) => {
        if (/VACUUM/.test(source)) vacuums++;
        await db.execAsync(source);
      },
    };
    const repo = createRepo(counted, { newId: randomUUID, now: () => Date.now(), later: clock.later });
    for (let i = 0; i < 3; i++) await secretChat(repo);
    const other = new DatabaseSync(path);
    const rows = other.prepare('SELECT id FROM conversations').iterate();
    rows.next(); // a snapshot from before the wipe: the VACUUM runs, its checkpoint can't empty the WAL

    await repo.deleteAll();
    expect(vacuums).toBe(1);
    expect(clock.pending()).toEqual([CHECKPOINT_RETRY_MS[0]]);
    rows.return?.();
    clock.fire();
    await vi.waitFor(() => expect(walBytes(path)).toBe(0));
    expect(vacuums).toBe(1);
    expect(onDisk(path)).toBe(false);
    other.close();
  });

  it('still rejects when the delete itself fails, so the screen can say so', async () => {
    const { db } = await setup();
    const failing: SqlDb = {
      ...db,
      runAsync: async () => {
        throw new Error('disk I/O error');
      },
    };
    const repo = createRepo(failing, { newId: randomUUID, now: () => Date.now() });
    await expect(repo.deleteConversation(randomUUID())).rejects.toThrow('disk I/O error');
  });
});
