import { errorFromResponse, ProviderError, toProviderError } from './errors';
import type { FetchLike, FinishReason, NormalizedChatChunk, TokenUsage } from './types';

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
export type UnsequencedChunk = DistributiveOmit<NormalizedChatChunk, 'seq'>;

/** Stamps chunks with a strictly increasing `seq` in the order the adapter produced them. */
export async function* sequence(source: AsyncIterable<UnsequencedChunk>): AsyncGenerator<NormalizedChatChunk> {
  let seq = 0;
  for await (const chunk of source) {
    yield { ...chunk, seq: seq++ } as NormalizedChatChunk;
  }
}

/**
 * Failures while waiting for headers after Stop was pressed are cancellations. expo/fetch rejects
 * them with a plain `FetchError`, not an AbortError, so the signal is the authority.
 */
function requestError(err: unknown, signal: AbortSignal | undefined, providerDisplayName: string): ProviderError {
  if (signal?.aborted) return new ProviderError({ kind: 'aborted', message: 'Cancelled', providerDisplayName });
  return toProviderError(err, providerDisplayName);
}

/** The credential values in a request's headers, so error bodies that echo them get scrubbed. */
function secretsIn(headers: Record<string, string>): string[] {
  return Object.entries(headers)
    .filter(([name]) => /^(authorization|x-api-key|x-goog-api-key)$/i.test(name))
    .map(([, value]) => value.replace(/^Bearer\s+/i, ''));
}

export async function openStream(opts: {
  fetch: FetchLike;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  signal?: AbortSignal;
  providerDisplayName: string;
}): Promise<ReadableStream<Uint8Array>> {
  let res;
  try {
    res = await opts.fetch(opts.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...opts.headers },
      body: JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (err) {
    throw requestError(err, opts.signal, opts.providerDisplayName);
  }
  if (!res.ok) throw await errorFromResponse(res, opts.providerDisplayName, secretsIn(opts.headers));
  if (!res.body) {
    throw new ProviderError({
      kind: 'protocol',
      message: 'Response had no body to stream.',
      providerDisplayName: opts.providerDisplayName,
    });
  }
  return res.body;
}

export async function getJson<T>(opts: {
  fetch: FetchLike;
  url: string;
  headers: Record<string, string>;
  signal?: AbortSignal;
  providerDisplayName: string;
}): Promise<T> {
  let res;
  try {
    res = await opts.fetch(opts.url, { method: 'GET', headers: opts.headers, signal: opts.signal });
  } catch (err) {
    throw requestError(err, opts.signal, opts.providerDisplayName);
  }
  if (!res.ok) throw await errorFromResponse(res, opts.providerDisplayName, secretsIn(opts.headers));
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ProviderError({
      kind: 'protocol',
      message: 'Model list was not valid JSON.',
      providerDisplayName: opts.providerDisplayName,
    });
  }
}

export function parseJson(data: string, providerDisplayName: string, secrets?: readonly (string | null | undefined)[]): unknown {
  try {
    return JSON.parse(data);
  } catch {
    throw new ProviderError({
      kind: 'protocol',
      message: `Unreadable stream event: ${data.slice(0, 80)}`,
      providerDisplayName,
      secrets,
    });
  }
}

export function truncatedStreamError(providerDisplayName: string): ProviderError {
  return new ProviderError({
    kind: 'network',
    message: 'The connection closed before the response finished.',
    providerDisplayName,
  });
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

export function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

export type { FinishReason, TokenUsage };
