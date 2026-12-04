import { describe, expect, it } from 'vitest';

import { describeDrop, fitContext } from './context';
import { estimateTokens } from './tokens';
import { createAsyncQueue, Mutex, TurnQueue } from './turnQueue';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('fitContext', () => {
  const msgs = (...tokens: number[]) => tokens.map((t, i) => ({ role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant', tokens: t }));

  it('keeps everything that fits', () => {
    expect(fitContext({ systemTokens: 50, messages: msgs(100, 100, 100), contextTokens: 1000, reserveForOutput: 200 })).toMatchObject({
      ok: true,
      firstIncluded: 0,
      droppedCount: 0,
    });
  });

  it('drops oldest first, reports exactly what was dropped, and never starts on an assistant turn', () => {
    const fit = fitContext({ systemTokens: 0, messages: msgs(300, 300, 300, 300, 300), contextTokens: 1000, reserveForOutput: 200 });
    // 800 available → the last two fit (600) but the window would start on an assistant reply; it is dropped too.
    expect(fit).toMatchObject({ ok: true, firstIncluded: 4, droppedCount: 4, droppedTokens: 1200 });
  });

  it('refuses a single message larger than the window instead of truncating it', () => {
    expect(fitContext({ systemTokens: 100, messages: msgs(5000), contextTokens: 4096, reserveForOutput: 512 })).toMatchObject({
      ok: false,
      reason: 'message-too-long',
    });
  });

  it('explains the drop in plain language', () => {
    expect(describeDrop(3, 4096)).toMatch(/^3 earlier messages didn’t fit in this on-device model’s 4,096-token context/);
  });
});

describe('estimateTokens', () => {
  it('is in the right ballpark for prose and CJK', () => {
    expect(estimateTokens('The quick brown fox jumps over the lazy dog.')).toBeGreaterThan(8);
    expect(estimateTokens('The quick brown fox jumps over the lazy dog.')).toBeLessThan(20);
    expect(estimateTokens('今日は良い天気です')).toBeGreaterThanOrEqual(9);
    expect(estimateTokens('')).toBe(0);
  });
});

describe('TurnQueue', () => {
  it('runs jobs for one key strictly in order even when earlier jobs are slower', async () => {
    const q = new TurnQueue();
    const log: string[] = [];
    await Promise.all(
      [30, 1, 10].map((ms, i) =>
        q.enqueue('c1', async () => {
          log.push(`start ${i}`);
          await sleep(ms);
          log.push(`end ${i}`);
        }),
      ),
    );
    expect(log).toEqual(['start 0', 'end 0', 'start 1', 'end 1', 'start 2', 'end 2']);
  });

  it('keeps going after a failed job and does not block other keys', async () => {
    const q = new TurnQueue();
    const log: string[] = [];
    const a = q.enqueue('c1', async () => {
      await sleep(20);
      throw new Error('boom');
    });
    const b = q.enqueue('c1', async () => void log.push('c1 second'));
    const c = q.enqueue('c2', async () => void log.push('c2 first'));
    await expect(a).rejects.toThrow('boom');
    await Promise.all([b, c]);
    expect(log).toEqual(['c2 first', 'c1 second']);
    expect(q.size('c1')).toBe(0);
  });
});

describe('Mutex', () => {
  it('serialises critical sections', async () => {
    const m = new Mutex();
    let inside = 0;
    let maxInside = 0;
    await Promise.all(
      Array.from({ length: 5 }, () =>
        m.run(async () => {
          inside++;
          maxInside = Math.max(maxInside, inside);
          await sleep(2);
          inside--;
        }),
      ),
    );
    expect(maxInside).toBe(1);
  });
});

describe('createAsyncQueue', () => {
  it('delivers pushed items in order, then ends', async () => {
    const q = createAsyncQueue<number>();
    setTimeout(() => {
      q.push(1);
      q.push(2);
      setTimeout(() => {
        q.push(3);
        q.end();
      }, 5);
    }, 5);
    const got: number[] = [];
    for await (const n of q.iterable) got.push(n);
    expect(got).toEqual([1, 2, 3]);
  });

  it('delivers items pushed before a failure, then throws', async () => {
    const q = createAsyncQueue<number>();
    q.push(1);
    q.fail(new Error('native crash'));
    const got: number[] = [];
    await expect(async () => {
      for await (const n of q.iterable) got.push(n);
    }).rejects.toThrow('native crash');
    expect(got).toEqual([1]);
  });
});
