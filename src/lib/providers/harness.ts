import { ProviderError } from './errors';
import type { NormalizedChatChunk, NormalizedChatRequest, TokenUsage } from './types';

/**
 * The fixed compatibility conversation (§8). Run against every configured provider — in the app
 * (Settings › Provider status) and in CI (`npm run test:providers`) — with the same adapters the
 * chat screen uses, so what passes here is what users get.
 *
 * It checks the failure modes BYOK clients are known for: deltas arriving out of order, streams
 * that end without a terminal event, a system prompt the adapter silently drops, and multi-turn
 * history sent in the wrong order.
 */
export const HARNESS_SYSTEM_PROMPT =
  'You are a conformance test. Follow the output format exactly. When asked for a codeword, the codeword is PERSIMMON.';

export const HARNESS_MESSAGES: NormalizedChatRequest['messages'] = [
  { role: 'user', content: 'Reply with exactly: READY' },
  { role: 'assistant', content: 'READY' },
  {
    role: 'user',
    content:
      'Write the integers from 1 to 12 in ascending order separated by single spaces, then a space, then the codeword. Output nothing else.',
  },
];

export interface HarnessCheck {
  name: string;
  passed: boolean;
  detail?: string;
}

export interface HarnessResult {
  ok: boolean;
  checks: HarnessCheck[];
  text: string;
  timeToFirstTokenMs: number | null;
  totalMs: number;
  usage: TokenUsage | null;
  error?: { kind: string; message: string };
}

type StreamFn = (request: NormalizedChatRequest) => AsyncIterable<NormalizedChatChunk>;

export async function runHarness(
  stream: StreamFn,
  model: string,
  opts: { signal?: AbortSignal; now?: () => number } = {},
): Promise<HarnessResult> {
  const now = opts.now ?? (() => Date.now());
  const started = now();
  let firstTokenAt: number | null = null;
  let text = '';
  let usage: TokenUsage | null = null;
  let lastSeq = -1;
  let seqOk = true;
  let doneCount = 0;
  let chunkAfterDone = false;

  try {
    for await (const chunk of stream({
      model,
      systemPrompt: HARNESS_SYSTEM_PROMPT,
      messages: HARNESS_MESSAGES,
      maxOutputTokens: 4096,
      signal: opts.signal,
    })) {
      if (chunk.seq !== lastSeq + 1) seqOk = false;
      lastSeq = chunk.seq;
      if (doneCount > 0) chunkAfterDone = true;
      if (chunk.type === 'text') {
        firstTokenAt ??= now();
        text += chunk.text;
      } else if (chunk.type === 'snapshot') {
        firstTokenAt ??= now();
        text = chunk.text;
      } else if (chunk.type === 'usage') {
        usage = chunk.usage;
      } else if (chunk.type === 'done') {
        doneCount++;
      }
    }
  } catch (err) {
    const e = err instanceof ProviderError ? err : new ProviderError({ kind: 'network', message: String(err), providerDisplayName: 'Provider' });
    return {
      ok: false,
      checks: [{ name: 'Request completes', passed: false, detail: e.userMessage }],
      text,
      timeToFirstTokenMs: firstTokenAt === null ? null : firstTokenAt - started,
      totalMs: now() - started,
      usage,
      error: { kind: e.kind, message: e.userMessage },
    };
  }

  const checks = evaluateHarnessOutput({ text, seqOk, doneCount, chunkAfterDone });
  return {
    ok: checks.every((c) => c.passed),
    checks,
    text,
    timeToFirstTokenMs: firstTokenAt === null ? null : firstTokenAt - started,
    totalMs: now() - started,
    usage,
  };
}

export function evaluateHarnessOutput(r: {
  text: string;
  seqOk: boolean;
  doneCount: number;
  chunkAfterDone: boolean;
}): HarnessCheck[] {
  const numbers = (r.text.match(/\d+/g) ?? []).map(Number);
  const expected = Array.from({ length: 12 }, (_, i) => i + 1);
  const inOrder = expected.every((n, i) => numbers[i] === n);
  return [
    { name: 'Streams text', passed: r.text.trim().length > 0 },
    { name: 'Chunks arrive in sequence', passed: r.seqOk },
    {
      name: 'Exactly one terminal event, last',
      passed: r.doneCount === 1 && !r.chunkAfterDone,
      detail: `done events: ${r.doneCount}`,
    },
    {
      name: 'Content arrives in order (1…12)',
      passed: inOrder,
      detail: inOrder ? undefined : `got: ${r.text.slice(0, 80)}`,
    },
    {
      name: 'System prompt honoured',
      passed: /persimmon/i.test(r.text),
      detail: /persimmon/i.test(r.text) ? undefined : 'codeword from the system prompt missing',
    },
  ];
}
