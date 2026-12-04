import { describe, expect, it } from 'vitest';

import { assessFit, LOCAL_MODELS, recommendModel } from './catalog';
import { chunkLength, downloadedBytes, nextChunk, planChunks, rangeHeader, retryDelayMs, validatePart } from './chunks';
import { diffCumulative, ThroughputMonitor } from './cumulative';
import { resolveRamTier } from './deviceTier';
import { planEviction } from './storage';

const GB = 1024 ** 3;

describe('resolveRamTier', () => {
  it('uses the identifier table first', () => {
    expect(resolveRamTier({ modelId: 'iPhone15,4' })).toEqual({ tier: 6, source: 'identifier' }); // iPhone 15
    expect(resolveRamTier({ modelId: 'iPhone16,1' })).toEqual({ tier: 8, source: 'identifier' }); // 15 Pro
    expect(resolveRamTier({ modelId: 'iPhone18,4' })).toEqual({ tier: 12, source: 'identifier' }); // iPhone Air
  });

  it('disambiguates storage-dependent iPad configurations from reported memory', () => {
    expect(resolveRamTier({ modelId: 'iPad16,5', totalMemory: 15.6 * GB }).tier).toBe(16);
    expect(resolveRamTier({ modelId: 'iPad16,5', totalMemory: 7.5 * GB }).tier).toBe(8);
  });

  it('falls back to the marketing name, then memory, then a conservative default', () => {
    expect(resolveRamTier({ modelId: 'iPhone19,1', modelName: 'iPhone 18 Pro' })).toEqual({ tier: 12, source: 'name' });
    expect(resolveRamTier({ modelId: 'iPhone99,9', totalMemory: 7.4 * GB })).toEqual({ tier: 8, source: 'memory' });
    expect(resolveRamTier({})).toEqual({ tier: 6, source: 'default' });
  });
});

describe('device-aware model recommendations (matches the §9 tier table)', () => {
  const byId = (id: string) => LOCAL_MODELS.find((m) => m.id === id)!;

  it('recommends a ~2B model on 6 GB, 4B on 8 GB, 9B on 12 GB, 12B on 16 GB', () => {
    expect(recommendModel(6)?.id).toBe('qwen3.5-2b-q4km');
    expect(recommendModel(8)?.id).toBe('qwen3.5-4b-q4km');
    expect(recommendModel(12)?.id).toBe('qwen3.5-9b-q4km');
    expect(recommendModel(16)?.id).toBe('gemma-4-12b-qat-q4_0');
    expect(recommendModel(4)?.id).toBe('lfm2.5-1.2b-q4km');
  });

  it('marks 4B as tight on 6 GB and 9B as too large on 8 GB', () => {
    expect(assessFit(byId('qwen3.5-4b-q4km'), 6).status).toBe('tight');
    expect(assessFit(byId('qwen3.5-9b-q4km'), 8).status).toBe('too-large');
    expect(assessFit(byId('gemma-4-12b-qat-q4_0'), 12).status).toBe('tight');
  });

  it('every catalog entry is pinned to a commit and has a SHA-256', () => {
    for (const m of LOCAL_MODELS) {
      expect(m.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(m.file.endsWith('.gguf')).toBe(true);
    }
  });
});

describe('chunked downloads', () => {
  it('covers every byte exactly once with inclusive ranges', () => {
    const chunks = planChunks(1000, 300);
    expect(chunks.map(rangeHeader)).toEqual(['bytes=0-299', 'bytes=300-599', 'bytes=600-899', 'bytes=900-999']);
    expect(chunks.reduce((n, c) => n + chunkLength(c), 0)).toBe(1000);
  });

  it('resumes from the first incomplete chunk after a restart', () => {
    const chunks = planChunks(1000, 300);
    const done = new Set([0, 1]);
    expect(nextChunk(chunks, done)?.index).toBe(2);
    expect(downloadedBytes(chunks, done, 50)).toBe(650);
    expect(nextChunk(chunks, new Set([0, 1, 2, 3]))).toBeUndefined();
  });

  it('rejects parts where the server ignored Range or the transfer was cut short', () => {
    const [c] = planChunks(1000, 300);
    expect(validatePart(c!, 300)).toBe('ok');
    expect(validatePart(c!, 1000)).toBe('range-ignored');
    expect(validatePart(c!, 120)).toBe('short');
  });
});

describe('planEviction', () => {
  const installed = [
    { id: 'old', sizeBytes: 3 * GB, lastUsedAt: 1 },
    { id: 'active', sizeBytes: 3 * GB, lastUsedAt: 2 },
    { id: 'recent', sizeBytes: 1 * GB, lastUsedAt: 3 },
  ];

  it('does nothing when there is room', () => {
    expect(planEviction({ installed, incomingBytes: 1 * GB, budgetBytes: 20 * GB, freeDiskBytes: 50 * GB })).toEqual({
      evict: [],
      freedBytes: 0,
      possible: true,
    });
  });

  it('evicts least recently used first and never the protected model', () => {
    const plan = planEviction({
      installed,
      incomingBytes: 3 * GB,
      budgetBytes: 8 * GB,
      freeDiskBytes: 50 * GB,
      protectedIds: new Set(['active']),
    });
    expect(plan.evict.map((m) => m.id)).toEqual(['old']);
    expect(plan.possible).toBe(true);
  });

  it('accounts for free disk space and reports when it cannot make room', () => {
    const plan = planEviction({
      installed,
      incomingBytes: 6 * GB,
      budgetBytes: 100 * GB,
      freeDiskBytes: 3 * GB, // needs 6 + 2 reserve − 3 = 5 GB; only 4 GB is evictable
      protectedIds: new Set(['active']),
    });
    expect(plan.possible).toBe(false);
  });
});

describe('diffCumulative', () => {
  it('turns cumulative text into appends, and rewrites into snapshots', () => {
    expect(diffCumulative('Hel', 'Hello')).toEqual({ kind: 'append', text: 'lo' });
    expect(diffCumulative('Hello', 'Hello')).toEqual({ kind: 'none' });
    expect(diffCumulative('Hello <th', 'Hello ')).toEqual({ kind: 'snapshot', text: 'Hello ' });
  });
});

describe('ThroughputMonitor', () => {
  it('flags a sustained slowdown after warm-up, not transient dips', () => {
    const m = new ThroughputMonitor();
    let t = 0;
    let last = { tokensPerSecond: 0, throttled: false };
    for (let i = 0; i < 200; i++) last = m.record((t += 50)); // 20 tok/s for 10 s
    expect(last.throttled).toBe(false);
    for (let i = 0; i < 10; i++) last = m.record((t += 200)); // 5 tok/s for 2 s
    expect(last.throttled).toBe(false);
    for (let i = 0; i < 15; i++) last = m.record((t += 200)); // … sustained for 5 s
    expect(last.throttled).toBe(true);
    for (let i = 0; i < 80; i++) last = m.record((t += 50)); // recovers
    expect(last.throttled).toBe(false);
  });
});

describe('retryDelayMs', () => {
  it('backs off after temporary failures and settles at five minutes', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(retryDelayMs)).toEqual([5_000, 15_000, 45_000, 120_000, 300_000, 300_000, 300_000]);
    expect(retryDelayMs(-1)).toBe(5_000);
  });
});
