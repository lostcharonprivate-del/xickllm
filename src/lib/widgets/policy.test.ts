import { describe, expect, it } from 'vitest';

import { downloadDetail, shouldPush } from './policy';

describe('shouldPush', () => {
  const last = { progress: 0.5, detail: '1.0 of 2.0 GB', at: 0 };

  it('always pushes the first update', () => {
    expect(shouldPush(null, { progress: 0, detail: 'x' }, 0)).toBe(true);
  });

  it('pushes progress only when it visibly moves', () => {
    expect(shouldPush(last, { progress: 0.51, detail: last.detail }, 1000)).toBe(false);
    expect(shouldPush(last, { progress: 0.52, detail: last.detail }, 1000)).toBe(true);
  });

  it('rate-limits text-only changes and refreshes stale activities', () => {
    expect(shouldPush({ ...last, progress: null }, { progress: null, detail: '120 tokens' }, 5_000)).toBe(false);
    expect(shouldPush({ ...last, progress: null }, { progress: null, detail: '120 tokens' }, 10_000)).toBe(true);
    expect(shouldPush(last, { progress: 0.5, detail: last.detail }, 30_000)).toBe(true);
  });

  it('pushes when switching between determinate and indeterminate', () => {
    expect(shouldPush(last, { progress: null, detail: last.detail }, 100)).toBe(true);
  });
});

describe('downloadDetail', () => {
  it('formats sizes in GB', () => {
    expect(downloadDetail(1.2 * 1024 ** 3, 2.74 * 1024 ** 3)).toBe('1.2 of 2.7 GB');
  });
});
