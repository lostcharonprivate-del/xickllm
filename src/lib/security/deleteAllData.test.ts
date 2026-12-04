import { describe, expect, it } from 'vitest';

import { deleteAllData, type DeleteAllDeps } from './deleteAllData';

type Ep = { instanceId: string; displayName: string };

function harness(opts: { failKeys?: string[]; wipe?: () => Promise<void>; exportsFail?: boolean } = {}) {
  const keychain = new Set(['a', 'b', 'c']);
  const log: string[] = [];
  let listed: string[] | null = null;
  const deps: DeleteAllDeps<Ep> = {
    endpoints: ['a', 'b', 'c'].map((id) => ({ instanceId: id, displayName: `Provider ${id.toUpperCase()}` })),
    deleteKey: async (id) => {
      log.push(`key ${id}`);
      if (opts.failKeys?.includes(id)) throw new Error('KeyChainException: I/O error.');
      keychain.delete(id);
    },
    onKeysDeleted: (kept) => {
      log.push('stores');
      listed = kept.map((e) => e.instanceId);
    },
    wipeDatabase: async () => {
      log.push('wipe');
      await opts.wipe?.();
    },
    removeExports: () => {
      log.push('exports');
      if (opts.exportsFail) throw new Error('EPERM');
    },
  };
  return { deps, keychain, log, listed: () => listed };
}

describe('deleteAllData', () => {
  it('removes every key, updates the stores, then wipes the database and the exports', async () => {
    const h = harness();
    await expect(deleteAllData(h.deps)).resolves.toEqual({ kept: [], problems: [] });
    expect(h.log).toEqual(['key a', 'key b', 'key c', 'stores', 'wipe', 'exports']);
    expect([...h.keychain]).toEqual([]);
    expect(h.listed()).toEqual([]);
  });

  it('keeps going when one key can’t be removed, and keeps that provider listed', async () => {
    const h = harness({ failKeys: ['b'] });
    const r = await deleteAllData(h.deps);
    expect([...h.keychain]).toEqual(['b']);
    expect(h.listed()).toEqual(['b']);
    expect(r.problems).toEqual(['The API key for Provider B couldn’t be removed.']);
    expect(h.log).toEqual(['key a', 'key b', 'key c', 'stores', 'wipe', 'exports']);
  });

  it('has removed every key before the database wipe starts, so a failed wipe leaves none', async () => {
    const h = harness({
      wipe: async () => {
        throw new Error('disk I/O error');
      },
    });
    const r = await deleteAllData(h.deps);
    expect([...h.keychain]).toEqual([]);
    expect(r.problems).toEqual(['Your chats and usage history couldn’t be deleted (disk I/O error).']);
  });

  it('…and a wipe the app never finishes (closed during it) leaves none either', async () => {
    const h = harness({ wipe: () => new Promise<void>(() => undefined) });
    void deleteAllData(h.deps);
    await new Promise<void>((r) => setImmediate(r));
    expect([...h.keychain]).toEqual([]);
    expect(h.listed()).toEqual([]);
    expect(h.log).toEqual(['key a', 'key b', 'key c', 'stores', 'wipe']);
  });

  it('reports every failure together', async () => {
    const h = harness({
      failKeys: ['a', 'c'],
      wipe: async () => {
        throw new Error('disk I/O error');
      },
      exportsFail: true,
    });
    const r = await deleteAllData(h.deps);
    expect(r.kept.map((e) => e.instanceId)).toEqual(['a', 'c']);
    expect(r.problems).toEqual([
      'The API key for Provider A, Provider C couldn’t be removed.',
      'Your chats and usage history couldn’t be deleted (disk I/O error).',
      'Exported chat files couldn’t be removed.',
    ]);
  });
});
