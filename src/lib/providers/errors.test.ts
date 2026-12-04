import { describe, expect, it } from 'vitest';

import { AnthropicStreamState } from './anthropic';
import { errorFromResponse, extractErrorMessage, ProviderError, streamError } from './errors';
import { GeminiStreamState } from './google';
import { getJson, openStream, parseJson } from './http';
import { OpenAIStreamState } from './openaiCompatible';
import type { FetchLike } from './types';

describe('extractErrorMessage', () => {
  it('reads FastAPI-style detail arrays (vLLM, LiteLLM)', () => {
    const body = JSON.stringify({ detail: [{ loc: ['body', 'temperature'], msg: 'Input should be less than 2', type: 'less_than' }] });
    expect(extractErrorMessage(body)).toBe('Input should be less than 2');
  });

  it('reads top-level arrays of error envelopes', () => {
    expect(extractErrorMessage(JSON.stringify([{ error: { code: 400, message: 'Bad thing' } }]))).toBe('Bad thing');
  });
});

describe('errorFromResponse', () => {
  // A made-up 32-character key with no recognisable prefix, like Mistral's. Built from parts so
  // secret scanners don't mistake this test value for a real key.
  const MISTRAL_LIKE = ['q7Wb3kLm', '9Xz2Rt5Y', 'v8Np4Hs6', 'Jd1Fg0Ce'].join('');

  it('redacts the key that was sent, whatever its shape', async () => {
    const res = { status: 401, text: async () => JSON.stringify({ message: `Unauthorized: token ${MISTRAL_LIKE}` }) };
    const err = await errorFromResponse(res, 'Mistral', [MISTRAL_LIKE]);
    expect(err.message).not.toContain(MISTRAL_LIKE);
    expect(err.userMessage).not.toContain(MISTRAL_LIKE.slice(0, 8));
  });

  it('redacts before truncating, so a key cut at the length limit leaves no fragment', async () => {
    const key = 'sk-proj-AbCdEfGhIjKlMnOpQrStUvWx';
    const body = `${'x'.repeat(290)} ${key}`;
    const err = await errorFromResponse({ status: 500, text: async () => body }, 'OpenAI');
    expect(err.message).not.toContain('sk-proj-AbC');
  });
});

describe('ProviderError.userMessage', () => {
  it('keeps the provider message for server errors', () => {
    const err = new ProviderError({ kind: 'server', message: 'upstream provider failed', providerDisplayName: 'Mock Mac' });
    expect(err.userMessage).toContain('upstream provider failed');
  });
});

describe('streamError', () => {
  it('classifies numeric codes like HTTP statuses', () => {
    const err = streamError({ code: 402, message: 'Insufficient credits' }, 'OpenRouter');
    expect(err.kind).toBe('quota');
    expect(err.retryable).toBe(false);
  });

  it('classifies string codes and Anthropic error types', () => {
    expect(streamError({ code: 'context_length_exceeded', message: 'too long' }, 'P').kind).toBe('context_length');
    expect(streamError({ type: 'invalid_request_error', message: 'prompt is too long: 1 > 0' }, 'P').kind).toBe('context_length');
    expect(streamError({ type: 'invalid_request_error', message: 'messages: bad' }, 'P').kind).toBe('bad_request');
    expect(streamError({ type: 'authentication_error', message: 'x' }, 'P').kind).toBe('auth');
    expect(streamError({ type: 'overloaded_error', message: 'Overloaded' }, 'P').kind).toBe('overloaded');
    expect(streamError({ type: 'rate_limit_error', message: 'slow down' }, 'P').kind).toBe('rate_limit');
    expect(streamError({ code: 'rate_limit_exceeded', message: 'slow down' }, 'P').kind).toBe('rate_limit');
  });

  it('falls back to a server error that keeps the message', () => {
    const err = streamError({ message: 'upstream provider failed' }, 'Mock Mac');
    expect(err.kind).toBe('server');
    expect(err.userMessage).toContain('upstream provider failed');
  });
});

describe('abort before response headers', () => {
  // expo/fetch rejects with a plain `FetchError` ("fetch failed: …"), never an AbortError.
  const cancellingFetch: FetchLike = (_url, init) =>
    new Promise((_, reject) => {
      if (init.signal?.aborted) {
        reject(new Error('fetch failed: The operation was aborted.'));
        return;
      }
      init.signal?.addEventListener('abort', () => reject(new Error('fetch failed: The request was canceled')));
    });

  it('reports a cancelled stream request as aborted, not a network failure', async () => {
    const controller = new AbortController();
    const pending = openStream({ fetch: cancellingFetch, url: 'http://x/chat', headers: {}, body: {}, signal: controller.signal, providerDisplayName: 'Ollama' });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: 'aborted' });
  });

  it('reports an already-aborted signal as aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      getJson({ fetch: cancellingFetch, url: 'http://x/models', headers: {}, signal: controller.signal, providerDisplayName: 'Ollama' }),
    ).rejects.toMatchObject({ kind: 'aborted' });
  });
});

describe('in-stream errors redact the key that was sent', () => {
  const KEY = ['q7Wb3kLm', '9Xz2Rt5Y', 'v8Np4Hs6', 'Jd1Fg0Ce'].join(''); // made up; no recognisable prefix, like Mistral or a LAN token
  const echo = (text: string) => expect(text).not.toContain(KEY.slice(0, 8));

  it('through streamError and parseJson directly', () => {
    const e = streamError({ message: `upstream auth failed for token ${KEY}` }, 'Mistral', [KEY]);
    echo(e.message);
    echo(e.userMessage);
    expect(() => parseJson(`unauthorized: token ${KEY} rejected`, 'Mistral', [KEY])).toThrowError(ProviderError);
    try {
      parseJson(`unauthorized: token ${KEY} rejected`, 'Mistral', [KEY]);
    } catch (err) {
      echo((err as ProviderError).userMessage);
    }
  });

  it('through every adapter stream state', () => {
    const catches = (fn: () => void) => {
      try {
        fn();
        throw new Error('expected a ProviderError');
      } catch (err) {
        expect(err).toBeInstanceOf(ProviderError);
        echo((err as ProviderError).message);
        echo((err as ProviderError).userMessage);
      }
    };
    catches(() => new OpenAIStreamState('Mistral', [KEY]).handle(JSON.stringify({ error: { message: `bad token ${KEY}` } })));
    catches(() => new OpenAIStreamState('Ollama', [KEY]).handle(`not json ${KEY}`));
    catches(() => new AnthropicStreamState('Anthropic', [KEY]).handle('error', JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: `bad credential ${KEY}` } })));
    catches(() => new GeminiStreamState('Gemini', [KEY]).handle(JSON.stringify({ error: { status: 'UNKNOWN', message: `bad credential ${KEY}` } })));
  });
});
