import { describe, expect, it } from 'vitest';

import { ReadGate, type Later } from './readGate';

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

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const flush = () => new Promise<void>((r) => setImmediate(r));

describe('ReadGate', () => {
  it('lets reads overlap', async () => {
    const gate = new ReadGate(manualClock().later);
    const a = deferred();
    const b = deferred();
    const started: string[] = [];
    const ra = gate.read(async () => {
      started.push('a');
      await a.promise;
    });
    const rb = gate.read(async () => {
      started.push('b');
      await b.promise;
    });
    await flush();
    expect(started).toEqual(['a', 'b']);
    a.resolve();
    b.resolve();
    await Promise.all([ra, rb]);
  });

  it('runs exclusive work only once the reads in flight finish, and holds new reads until it is done', async () => {
    const clock = manualClock();
    const gate = new ReadGate(clock.later);
    const log: string[] = [];
    const inFlight = deferred();
    const r1 = gate.read(async () => {
      log.push('read 1 start');
      await inFlight.promise;
      log.push('read 1 end');
    });
    await flush();
    const work = deferred();
    const ex = gate.exclusive(async () => {
      log.push('exclusive start');
      await work.promise;
      log.push('exclusive end');
      return 42;
    }, 1_000);
    const r2 = gate.read(async () => {
      log.push('read 2');
    });
    await flush();
    expect(log).toEqual(['read 1 start']);
    expect(clock.pending()).toEqual([1_000]);

    inFlight.resolve();
    await flush();
    expect(log).toEqual(['read 1 start', 'read 1 end', 'exclusive start']);
    expect(clock.pending()).toEqual([]); // the drain timer is cancelled once the reads finish

    work.resolve();
    await expect(ex).resolves.toEqual({ ran: true, value: 42 });
    await Promise.all([r1, r2]);
    expect(log).toEqual(['read 1 start', 'read 1 end', 'exclusive start', 'exclusive end', 'read 2']);
  });

  it('runs exclusive work at once when nothing is reading', async () => {
    const clock = manualClock();
    const gate = new ReadGate(clock.later);
    await expect(gate.exclusive(async () => 'ok', 1_000)).resolves.toEqual({ ran: true, value: 'ok' });
    expect(clock.pending()).toEqual([]);
  });

  it('gives up after the drain timeout if a read never finishes, without running the work', async () => {
    const clock = manualClock();
    const gate = new ReadGate(clock.later);
    const stuck = deferred();
    const r1 = gate.read(() => stuck.promise);
    await flush();
    let ran = false;
    const ex = gate.exclusive(async () => {
      ran = true;
    }, 2_000);
    const r2 = gate.read(async () => 'queued read');
    await flush();
    expect(clock.pending()).toEqual([2_000]);

    clock.fire();
    await expect(ex).resolves.toEqual({ ran: false });
    expect(ran).toBe(false);
    await expect(r2).resolves.toBe('queued read'); // reads held back go ahead
    stuck.resolve();
    await r1;
  });

  it('stays usable after a read or the exclusive work fails', async () => {
    const gate = new ReadGate(manualClock().later);
    await expect(
      gate.read(async () => {
        throw new Error('read failed');
      }),
    ).rejects.toThrow('read failed');
    await expect(
      gate.exclusive(async () => {
        throw new Error('checkpoint failed');
      }, 1_000),
    ).rejects.toThrow('checkpoint failed');
    await expect(gate.read(async () => 'still reads')).resolves.toBe('still reads');
    await expect(gate.exclusive(async () => 'again', 1_000)).resolves.toEqual({ ran: true, value: 'again' });
  });

  it('refuses overlapping exclusive calls', async () => {
    const gate = new ReadGate(manualClock().later);
    const work = deferred();
    const first = gate.exclusive(() => work.promise, 1_000);
    await expect(gate.exclusive(async () => undefined, 1_000)).rejects.toThrow(/must not overlap/);
    work.resolve();
    await expect(first).resolves.toEqual({ ran: true, value: undefined });
  });
});
