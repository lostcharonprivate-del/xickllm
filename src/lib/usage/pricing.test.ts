import { describe, expect, it } from 'vitest';

import { computeCostUSD, formatUSD, lookupPrice, normalizeModelId } from './pricing';

describe('lookupPrice', () => {
  it('prices first-party Anthropic models, including dated snapshots', () => {
    expect(lookupPrice('anthropic', 'claude-opus-5')).toEqual({ input: 5, output: 25, cachedInput: 0.5 });
    expect(lookupPrice('anthropic', 'claude-haiku-4-5-20251001')?.input).toBe(1);
    // opus-5-5 must not fall back to the opus-5 entry
    expect(lookupPrice('anthropic', 'claude-opus-5-5')?.input).toBe(4);
  });

  it('matches dotted and dashed spellings of the same model', () => {
    expect(normalizeModelId('grok-4.7')).toBe('grok-4-7');
    expect(lookupPrice('xai', 'grok-4.7')).not.toBeNull();
    expect(lookupPrice('google', 'gemini-3.8-flash')).not.toBeNull();
  });

  it('uses the longest matching entry and requires a word boundary', () => {
    const sol = lookupPrice('openai', 'gpt-6-sol');
    const astra = lookupPrice('openai', 'gpt-6-astra');
    expect(sol).not.toBeNull();
    expect(astra).not.toBeNull();
    expect(astra!.input).toBeGreaterThan(sol!.input);
    expect(lookupPrice('openai', 'gpt-6-solstice')).toBeNull();
  });

  it('prices dated snapshots like their model, never a newer version as an older one', () => {
    expect(lookupPrice('openai', 'gpt-4o-2024-12-01')).toEqual(lookupPrice('openai', 'gpt-4o'));
    expect(lookupPrice('openai', 'gpt-5-2026-10-01')).toEqual(lookupPrice('openai', 'gpt-5'));
    expect(lookupPrice('openai', 'gpt-5.9')).toBeNull();
    expect(lookupPrice('openai', 'gpt-5-9-2026-10-01')).toBeNull();
  });

  it('prices OpenRouter "vendor/model" ids from the vendor tables', () => {
    expect(lookupPrice('openrouter', 'anthropic/claude-sonnet-5')?.input).toBe(2);
  });

  it('returns null for unknown models so the dashboard can ask for a price', () => {
    expect(lookupPrice('groq', 'some-new-model')).toBeNull();
    expect(lookupPrice('custom', 'llama')).toBeNull();
  });

  it('prefers user overrides', () => {
    expect(lookupPrice('groq', 'x', { 'groq:x': { input: 0.5, output: 1 } })).toEqual({ input: 0.5, output: 1 });
  });
});

describe('computeCostUSD', () => {
  it('bills cached input at the cache rate', () => {
    const cost = computeCostUSD(
      { inputTokens: 1_000_000, outputTokens: 100_000, cachedInputTokens: 400_000 },
      { input: 5, output: 25, cachedInput: 0.5 },
    );
    // 600k × $5 + 400k × $0.5 + 100k × $25
    expect(cost).toBeCloseTo(3 + 0.2 + 2.5, 10);
  });

  it('falls back to the input rate when no cache rate is published', () => {
    expect(computeCostUSD({ inputTokens: 1000, outputTokens: 0, cachedInputTokens: 1000 }, { input: 1, output: 2 })).toBeCloseTo(0.001);
  });
});

describe('formatUSD', () => {
  it('keeps precision for tiny per-turn costs', () => {
    expect(formatUSD(0.00031)).toBe('$0.0003');
    expect(formatUSD(0.123)).toBe('$0.123');
    expect(formatUSD(12.3)).toBe('$12.30');
  });
});
