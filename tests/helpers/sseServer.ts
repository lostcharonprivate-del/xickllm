import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Route {
  status?: number;
  contentType?: string;
  /** Raw response body. Streamed in randomly sized byte slices unless `chunkSizes` is given. */
  body: string;
  chunkSizes?: number[];
}

export interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

/**
 * Local HTTP server that streams fixtures in awkward byte slices (mid-line, mid-CRLF,
 * mid-UTF-8) so adapters are exercised through real `fetch` + `ReadableStream`, not mocks.
 */
export async function startSseServer(routes: Record<string, Route | ((req: RecordedRequest) => Route)>) {
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((req, res: ServerResponse) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', async () => {
      const recorded: RecordedRequest = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: raw };
      requests.push(recorded);
      const path = (req.url ?? '').split('?')[0]!;
      const entry = routes[path];
      if (!entry) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end('{"error":{"message":"no route"}}');
        return;
      }
      const route = typeof entry === 'function' ? entry(recorded) : entry;
      res.writeHead(route.status ?? 200, { 'Content-Type': route.contentType ?? 'text/event-stream' });
      const bytes = Buffer.from(route.body, 'utf8');
      let offset = 0;
      let i = 0;
      let seed = 7;
      const rand = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed;
      };
      while (offset < bytes.length) {
        const size = route.chunkSizes ? route.chunkSizes[i++ % route.chunkSizes.length]! : 1 + (rand() % 23);
        res.write(bytes.subarray(offset, offset + size));
        offset += size;
        await new Promise((r) => setImmediate(r));
      }
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export const sse = (events: { event?: string; data: unknown }[], opts: { crlf?: boolean } = {}) => {
  const nl = opts.crlf ? '\r\n' : '\n';
  return events
    .map((e) => `${e.event ? `event: ${e.event}${nl}` : ''}data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}${nl}${nl}`)
    .join('');
};
