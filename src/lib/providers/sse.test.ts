import { describe, expect, it } from 'vitest';

import { readSSE, SSEParser } from './sse';

function streamOf(parts: Uint8Array[]): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i < parts.length) controller.enqueue(parts[i++]!);
      else controller.close();
    },
  });
}

async function collect(parts: Uint8Array[]) {
  const out = [];
  for await (const e of readSSE(streamOf(parts))) out.push(e);
  return out;
}

describe('SSEParser', () => {
  it('parses events, event types, comments and multi-line data', () => {
    const p = new SSEParser();
    const events = p.push(': keep-alive\nevent: delta\ndata: {"a":1}\n\ndata: line1\ndata: line2\n\n');
    expect(events).toEqual([
      { event: 'delta', data: '{"a":1}' },
      { event: 'message', data: 'line1\nline2' },
    ]);
  });

  it('handles CRLF and bare CR line endings, including CRLF split across pushes', () => {
    const p = new SSEParser();
    const a = p.push('data: one\r');
    const b = p.push('\n\r\ndata: two\r\r');
    expect([...a, ...b].map((e) => e.data)).toEqual(['one', 'two']);
  });

  it('keeps partial lines across pushes', () => {
    const p = new SSEParser();
    expect(p.push('da')).toEqual([]);
    expect(p.push('ta: hel')).toEqual([]);
    expect(p.push('lo\n')).toEqual([]);
    expect(p.push('\n')).toEqual([{ event: 'message', data: 'hello' }]);
  });

  it('flushes an unterminated final event at end of stream', () => {
    const p = new SSEParser();
    p.push('data: tail');
    expect(p.end()).toEqual([{ event: 'message', data: 'tail' }]);
  });

  it('strips exactly one leading space from values', () => {
    const p = new SSEParser();
    expect(p.push('data:  two spaces\n\n')[0]!.data).toBe(' two spaces');
  });
});

describe('readSSE', () => {
  it('decodes multi-byte UTF-8 split across network chunks', async () => {
    const bytes = new TextEncoder().encode('data: héllo 🌍 世界\n\n');
    // Split every byte into its own chunk: every multi-byte sequence is torn apart.
    const parts = Array.from(bytes, (b) => new Uint8Array([b]));
    const events = await collect(parts);
    expect(events).toEqual([{ event: 'message', data: 'héllo 🌍 世界' }]);
  });

  it('stops when the signal is aborted', async () => {
    const controller = new AbortController();
    const parts = [new TextEncoder().encode('data: a\n\n'), new TextEncoder().encode('data: b\n\n')];
    const seen: string[] = [];
    await expect(async () => {
      for await (const e of readSSE(streamOf(parts), controller.signal)) {
        seen.push(e.data);
        controller.abort();
      }
    }).rejects.toThrow(/cancelled/);
    expect(seen).toEqual(['a']);
  });

  it('reports a read that fails because of Stop as an abort, whatever the body errored with', async () => {
    const controller = new AbortController();
    // expo/fetch errors the body with the signal's reason, which need not be an AbortError.
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        controller.signal.addEventListener('abort', () => c.error(new Error('stream torn down')));
      },
    });
    const pending = (async () => {
      for await (const _ of readSSE(body, controller.signal)) void _;
    })();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
