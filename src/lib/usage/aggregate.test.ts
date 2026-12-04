import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { summarizeUsage, type UsageRow } from './aggregate';

const NOW = new Date(2026, 8, 27, 15, 30).getTime();
const HOUR = 3600_000;
const DAY = 24 * HOUR;

const row = (over: Partial<UsageRow>): UsageRow => ({
  createdAt: NOW - HOUR,
  target: 'cloud',
  providerLabel: 'OpenAI',
  model: 'gpt-6-sol',
  inputTokens: 100,
  outputTokens: 50,
  costUSD: 0.01,
  priced: true,
  ...over,
});

describe('summarizeUsage', () => {
  it('totals by provider and model, sorted by spend', () => {
    const s = summarizeUsage(
      [
        row({}),
        row({ providerLabel: 'Anthropic', model: 'claude-opus-5', costUSD: 0.05 }),
        row({ target: 'local', providerLabel: 'On device', model: 'qwen3.5-4b', costUSD: 0 }),
      ],
      'week',
      NOW,
    );
    expect(s.totalCostUSD).toBeCloseTo(0.06);
    expect(s.cloudTurns).toBe(2);
    expect(s.localTurns).toBe(1);
    expect(s.byProvider.map((p) => p.label)).toEqual(['Anthropic', 'OpenAI', 'On device']);
    expect(s.totalTokens).toBe(450);
  });

  it('buckets by day for week/month and excludes rows outside the range', () => {
    const s = summarizeUsage(
      [row({ createdAt: NOW - 2 * DAY }), row({ createdAt: NOW - 10 * DAY }), row({ createdAt: NOW - 40 * DAY })],
      'week',
      NOW,
    );
    expect(s.buckets).toHaveLength(7);
    expect(s.totalCostUSD).toBeCloseTo(0.01);
    expect(s.buckets[4]!.costUSD).toBeCloseTo(0.01);

    const m = summarizeUsage([row({ createdAt: NOW - 10 * DAY }), row({ createdAt: NOW - 40 * DAY })], 'month', NOW);
    expect(m.buckets).toHaveLength(30);
    expect(m.totalCostUSD).toBeCloseTo(0.01);
  });

  it('uses 24 hourly buckets for the day view', () => {
    const s = summarizeUsage([row({ createdAt: NOW - 30 * 60_000 }), row({ createdAt: NOW - 25 * HOUR })], 'day', NOW);
    expect(s.buckets).toHaveLength(24);
    expect(s.buckets.at(-1)!.costUSD).toBeCloseTo(0.01);
    expect(s.totalCostUSD).toBeCloseTo(0.01);
  });

  it('lists cloud models that have no known price', () => {
    const s = summarizeUsage([row({ priced: false, providerLabel: 'Groq', model: 'new-model', costUSD: 0 })], 'week', NOW);
    expect(s.unpricedModels).toEqual(['Groq · new-model']);
  });
});

describe('day buckets across a daylight-saving change', () => {
  const tz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/New_York';
  });
  afterAll(() => {
    process.env.TZ = tz;
  });

  it.each([
    ['spring forward', [2026, 2, 10], '3/4', '3/10'],
    ['fall back', [2026, 10, 3], '10/28', '11/3'],
  ] as const)('starts every bucket at local midnight after %s', (_, [y, m, d], first, last) => {
    const now = new Date(y, m, d, 12).getTime(); // built here, after TZ is set
    const s = summarizeUsage([row({ createdAt: now - HOUR })], 'week', now);
    expect(s.buckets.map((b) => new Date(b.start).getHours())).toEqual(Array(7).fill(0));
    expect(s.buckets[0]!.label).toBe(first);
    expect(s.buckets.at(-1)!.label).toBe(last);
    expect(s.buckets.at(-1)!.costUSD).toBeCloseTo(0.01); // today's spend is in today's column
  });
});
