import { describe, expect, it, vi } from 'vitest';

// Simulate a reply the Markdown previewer cannot handle: the Chats list must still load.
vi.mock('@/lib/chat/markdown', () => ({
  markdownPreview: () => {
    throw new RangeError('Maximum call stack size exceeded');
  },
}));

const { safePreview } = await import('./repo');

describe('safePreview', () => {
  it('falls back to the plain start of a reply the previewer rejects', () => {
    expect(safePreview('Hello   **world**\n\nmore')).toBe('Hello **world** more');
  });

  it('still cuts the fallback at maxLength with an ellipsis', () => {
    const out = safePreview('x'.repeat(5_000), 240);
    expect(out).toHaveLength(240);
    expect(out.endsWith('…')).toBe(true);
  });
});
