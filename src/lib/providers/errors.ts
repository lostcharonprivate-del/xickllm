import { redactSecrets } from '@/lib/security/redact';

export type ProviderErrorKind =
  | 'auth'
  | 'permission'
  | 'quota'
  | 'rate_limit'
  | 'not_found'
  | 'bad_request'
  | 'context_length'
  | 'overloaded'
  | 'server'
  | 'network'
  | 'aborted'
  | 'protocol';

const RETRYABLE: ReadonlySet<ProviderErrorKind> = new Set(['rate_limit', 'overloaded', 'server', 'network']);

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status?: number;
  readonly providerDisplayName: string;
  readonly retryable: boolean;

  constructor(opts: {
    kind: ProviderErrorKind;
    message: string;
    providerDisplayName: string;
    status?: number;
    /** The credentials that were sent, so keys with no recognisable prefix are scrubbed too. */
    secrets?: readonly (string | null | undefined)[];
  }) {
    super(redactSecrets(opts.message, opts.secrets));
    this.name = 'ProviderError';
    this.kind = opts.kind;
    this.status = opts.status;
    this.providerDisplayName = opts.providerDisplayName;
    this.retryable = RETRYABLE.has(opts.kind);
  }

  /** One line suitable for the chat bubble. */
  get userMessage(): string {
    const p = this.providerDisplayName;
    switch (this.kind) {
      case 'auth':
        return `${p} rejected the API key. Check it in Models & Providers.`;
      case 'permission':
        return `${p} says this key can't use that model.`;
      case 'quota':
        return `${p} reports the account is out of credit or over its quota.`;
      case 'rate_limit':
        return `${p} is rate-limiting this key. Try again in a moment.`;
      case 'not_found':
        return `${p} doesn't recognise that model. Refresh the model list.`;
      case 'context_length':
        return `The conversation is longer than this ${p} model accepts.`;
      case 'overloaded':
        return `${p} is overloaded right now. Try again shortly.`;
      case 'server':
        return `${p} had a server error (${this.status ?? 'unknown'}). ${this.message}`;
      case 'network':
        return `Couldn't reach ${p}. Check your connection.`;
      case 'aborted':
        return 'Stopped.';
      case 'protocol':
        return `${p} sent a response this app couldn't read. ${this.message}`;
      case 'bad_request':
      default:
        return `${p}: ${this.message}`;
    }
  }
}

export function classifyHttpError(status: number, body: string): ProviderErrorKind {
  const lower = body.toLowerCase();
  if (/context[_ ]length|too many tokens|maximum context|prompt is too long|input is too long/.test(lower)) {
    return 'context_length';
  }
  if (status === 401) return 'auth';
  if (status === 402 || /insufficient_quota|credit balance|billing/.test(lower)) return 'quota';
  if (status === 403) return 'permission';
  if (status === 404) return 'not_found';
  if (status === 408) return 'network';
  if (status === 429) return 'rate_limit';
  if (status === 529 || /overloaded/.test(lower)) return 'overloaded';
  if (status >= 500) return 'server';
  if (status === 400 && /api key|api_key|invalid key|x-api-key/.test(lower)) return 'auth';
  return 'bad_request';
}

/** Pulls the human-readable message out of the common JSON error envelopes. */
export function extractErrorMessage(body: string): string {
  try {
    const json = JSON.parse(body) as unknown;
    const pick = (v: unknown): string | undefined => {
      if (typeof v === 'string') return v;
      // Before the object branch: arrays are objects too (FastAPI's `detail: [{ msg }]`).
      if (Array.isArray(v)) return pick(v[0]);
      if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        return pick(o.message) ?? pick(o.error) ?? pick(o.detail) ?? pick(o.msg);
      }
      return undefined;
    };
    const msg = pick(json);
    if (msg) return msg.slice(0, 300);
  } catch {
    // not JSON
  }
  return body.trim().slice(0, 300) || 'Unknown error';
}

export async function errorFromResponse(
  res: { status: number; text(): Promise<string> },
  providerDisplayName: string,
  secrets?: readonly (string | null | undefined)[],
): Promise<ProviderError> {
  let body = '';
  try {
    body = await res.text();
  } catch {
    // ignore
  }
  // Redact before extracting: the 300-character cut could otherwise leave a key fragment too
  // short for the patterns to recognise.
  body = redactSecrets(body, secrets);
  return new ProviderError({
    kind: classifyHttpError(res.status, body),
    status: res.status,
    message: extractErrorMessage(body),
    providerDisplayName,
    secrets,
  });
}

/** HTTP status equivalents for the string codes/types providers put in in-stream error objects. */
const STREAM_ERROR_STATUS: Record<string, number> = {
  invalid_request_error: 400,
  authentication_error: 401,
  invalid_api_key: 401,
  billing_error: 402,
  insufficient_quota: 402,
  permission_error: 403,
  not_found_error: 404,
  model_not_found: 404,
  request_too_large: 413,
  rate_limit_error: 429,
  rate_limit_exceeded: 429,
  api_error: 500,
  overloaded_error: 529,
};

/**
 * An error object that arrives inside a 200 stream (OpenAI dialect `error`, Anthropic `event: error`,
 * Gemini `error`). Classified like the HTTP error it stands for, keeping the provider's message.
 */
export function streamError(
  err: { message?: unknown; code?: unknown; type?: unknown; status?: unknown },
  providerDisplayName: string,
  /** The credentials sent with the request, so a key echoed inside the stream is scrubbed like an HTTP error body. */
  secrets?: readonly (string | null | undefined)[],
): ProviderError {
  const message = typeof err.message === 'string' && err.message ? err.message : 'Error in stream';
  const code = typeof err.code === 'number' ? err.code : undefined;
  const names = [err.type, err.code, err.status].filter((v): v is string => typeof v === 'string');
  const status = code ?? names.map((n) => STREAM_ERROR_STATUS[n]).find((s) => s !== undefined) ?? 500;
  return new ProviderError({
    kind: classifyHttpError(status, [message, ...names].join(' ')),
    status: code,
    message,
    providerDisplayName,
    secrets,
  });
}

export function toProviderError(err: unknown, providerDisplayName: string): ProviderError {
  if (err instanceof ProviderError) return err;
  const e = err as { name?: string; message?: string } | undefined;
  if (e?.name === 'AbortError') {
    return new ProviderError({ kind: 'aborted', message: 'Cancelled', providerDisplayName });
  }
  return new ProviderError({
    kind: 'network',
    message: e?.message ?? String(err),
    providerDisplayName,
  });
}
