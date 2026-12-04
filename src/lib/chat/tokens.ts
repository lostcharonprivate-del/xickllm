/**
 * Fast token estimate for routing and budgeting before a request exists. The local engine uses
 * the model's real tokenizer where exact counts matter (context fitting); cloud usage comes from
 * the provider's own counts.
 */
const WIDE = /[぀-ヿ㐀-鿿가-힯豈-﫿]/g;

export function estimateTokens(text: string): number {
  if (!text) return 0;
  const wide = text.match(WIDE)?.length ?? 0;
  const rest = text.length - wide;
  // ~4 chars/token for Latin-script prose, ~1 token per CJK/Hangul character; +4 per-message framing.
  return Math.ceil(rest / 4 + wide) + 4;
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}
