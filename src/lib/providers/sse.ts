/**
 * Server-Sent Events parsing per the WHATWG spec, fed from a fetch `ReadableStream`.
 *
 * Chunk boundaries from the network are arbitrary: they split lines, CRLF pairs and multi-byte
 * UTF-8 sequences. The decoder runs in streaming mode and the parser keeps partial lines, so
 * events come out whole and in arrival order regardless of how bytes were chunked.
 */

export interface SSEEvent {
  event: string;
  data: string;
  id?: string;
}

export class SSEParser {
  private buffer = '';
  private dataLines: string[] = [];
  private eventType = '';
  private lastId: string | undefined;
  private sawCR = false;

  /** Feeds decoded text; returns the events completed by it. */
  push(text: string): SSEEvent[] {
    const events: SSEEvent[] = [];
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      if (ch === 10 /* \n */) {
        if (this.sawCR) {
          // Second half of a CRLF split across (or within) chunks.
          this.sawCR = false;
          start = i + 1;
          continue;
        }
        this.buffer += text.slice(start, i);
        this.line(this.buffer, events);
        this.buffer = '';
        start = i + 1;
      } else if (ch === 13 /* \r */) {
        this.buffer += text.slice(start, i);
        this.line(this.buffer, events);
        this.buffer = '';
        this.sawCR = true;
        start = i + 1;
      } else {
        this.sawCR = false;
      }
    }
    this.buffer += text.slice(start);
    return events;
  }

  /** Flushes a trailing event the server didn't terminate with a blank line. */
  end(): SSEEvent[] {
    const events: SSEEvent[] = [];
    if (this.buffer.length > 0) {
      this.line(this.buffer, events);
      this.buffer = '';
    }
    this.dispatch(events);
    return events;
  }

  private line(line: string, out: SSEEvent[]) {
    if (line === '') {
      this.dispatch(out);
      return;
    }
    if (line.startsWith(':')) return; // comment / keep-alive (e.g. ": OPENROUTER PROCESSING")
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'data':
        this.dataLines.push(value);
        break;
      case 'event':
        this.eventType = value;
        break;
      case 'id':
        if (!value.includes('\0')) this.lastId = value;
        break;
      default:
        break; // `retry` and unknown fields are irrelevant for one-shot completions
    }
  }

  private dispatch(out: SSEEvent[]) {
    const data = this.dataLines.join('\n');
    // As the SSE spec says: an empty data buffer (no data lines, or a bare "data:" keep-alive) is
    // not an event, so adapters never JSON.parse an empty string.
    if (data === '') {
      this.dataLines = [];
      this.eventType = '';
      return;
    }
    out.push({
      event: this.eventType || 'message',
      data,
      ...(this.lastId !== undefined ? { id: this.lastId } : {}),
    });
    this.dataLines = [];
    this.eventType = '';
  }
}

export async function* readSSE(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<SSEEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  const parser = new SSEParser();
  try {
    while (true) {
      if (signal?.aborted) throw abortError();
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (err) {
        // expo/fetch errors the body with whatever reason Stop gave, not necessarily an AbortError.
        if (signal?.aborted) throw abortError();
        throw err;
      }
      const { value, done } = chunk;
      if (done) break;
      if (value && value.byteLength > 0) {
        yield* parser.push(decoder.decode(value, { stream: true }));
      }
    }
    const tail = decoder.decode();
    if (tail) yield* parser.push(tail);
    yield* parser.end();
  } finally {
    try {
      await reader.cancel();
    } catch {
      // already closed
    }
    reader.releaseLock?.();
  }
}

export function abortError(): Error {
  const err = new Error('The request was cancelled.');
  err.name = 'AbortError';
  return err;
}
