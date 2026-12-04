import { afterEach, describe, expect, it } from 'vitest';

import { ProviderError } from '@/lib/providers/errors';
import { runHarness } from '@/lib/providers/harness';
import { createProvider } from '@/lib/providers/registry';
import type { EndpointConfig, FetchLike, NormalizedChatChunk, ProviderKind } from '@/lib/providers/types';

import { sse, startSseServer } from './helpers/sseServer';

const KEY = 'sk-test-abcdefghijklmnopqrstuvwxyz0123';
const nodeFetch = fetch as unknown as FetchLike;

let closeServer: (() => Promise<void>) | null = null;
afterEach(async () => {
  await closeServer?.();
  closeServer = null;
});

function endpoint(kind: ProviderKind, baseUrl: string): EndpointConfig {
  return { instanceId: `${kind}-1`, kind, displayName: kind, baseUrl };
}

async function drain(iter: AsyncIterable<NormalizedChatChunk>) {
  const chunks: NormalizedChatChunk[] = [];
  for await (const c of iter) chunks.push(c);
  const text = chunks.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('');
  const reasoning = chunks.flatMap((c) => (c.type === 'reasoning' ? [c.text] : [])).join('');
  return { chunks, text, reasoning };
}

function expectWellFormed(chunks: NormalizedChatChunk[]) {
  chunks.forEach((c, i) => expect(c.seq).toBe(i));
  expect(chunks.filter((c) => c.type === 'done')).toHaveLength(1);
  expect(chunks.at(-1)!.type).toBe('done');
}

const openAIStream = (parts: string[], opts: { usage?: boolean } = {}) =>
  sse([
    { data: { choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] } },
    ...parts.map((p) => ({ data: { choices: [{ index: 0, delta: { content: p } }] } })),
    { data: { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] } },
    ...(opts.usage
      ? [
          {
            data: {
              choices: [],
              usage: {
                prompt_tokens: 42,
                completion_tokens: 7,
                prompt_tokens_details: { cached_tokens: 10 },
                completion_tokens_details: { reasoning_tokens: 3 },
              },
            },
          },
        ]
      : []),
    { data: '[DONE]' },
  ]);

describe('OpenAI-compatible adapter', () => {
  it('streams ordered deltas with usage and sends the right request', async () => {
    const parts = ['1 2', ' 3 4', ' 5 6 7 8 9 10 11 12', ' PERSIMMON 🍑'];
    const server = await startSseServer({ '/v1/chat/completions': { body: openAIStream(parts, { usage: true }) } });
    closeServer = server.close;
    const provider = createProvider(endpoint('openai', `${server.baseUrl}/v1`), {
      fetch: nodeFetch,
      getApiKey: async () => KEY,
    });
    const { chunks, text } = await drain(
      provider.streamCompletion({
        model: 'gpt-6-sol',
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'hi' }],
        maxOutputTokens: 100,
      }),
    );
    expect(text).toBe(parts.join(''));
    expectWellFormed(chunks);
    expect(chunks.find((c) => c.type === 'usage')).toMatchObject({
      usage: { inputTokens: 42, outputTokens: 7, cachedInputTokens: 10, reasoningTokens: 3 },
    });

    const req = server.requests[0]!;
    expect(req.headers.authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(req.body);
    expect(body.messages).toEqual([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hi' },
    ]);
    expect(body.max_completion_tokens).toBe(100);
    expect(body.max_tokens).toBeUndefined();
    expect(body.stream_options).toEqual({ include_usage: true });
    expect(body.temperature).toBeUndefined();
  });

  it('passes the fixed compatibility harness against a well-behaved server', async () => {
    const server = await startSseServer({
      '/chat/completions': { body: openAIStream(['1 2 3 4 5 6', ' 7 8 9 10 11 12 PERSIMMON']) },
    });
    closeServer = server.close;
    const provider = createProvider(endpoint('openrouter', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    const result = await runHarness((r) => provider.streamCompletion(r), 'openrouter/auto');
    expect(result.checks.filter((c) => !c.passed)).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('fails the harness when content arrives out of order', async () => {
    const server = await startSseServer({
      '/chat/completions': { body: openAIStream(['1 2 4 3 5 6', ' 7 8 9 10 11 12 PERSIMMON']) },
    });
    closeServer = server.close;
    const provider = createProvider(endpoint('custom', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => null });
    const result = await runHarness((r) => provider.streamCompletion(r), 'llama');
    expect(result.ok).toBe(false);
    expect(result.checks.find((c) => c.name.startsWith('Content arrives'))?.passed).toBe(false);
  });

  it('ignores SSE comments (OpenRouter keep-alives) and handles CRLF framing', async () => {
    const body =
      ': OPENROUTER PROCESSING\r\n\r\n' +
      sse([{ data: { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] } }, { data: '[DONE]' }], { crlf: true });
    const server = await startSseServer({ '/chat/completions': { body } });
    closeServer = server.close;
    const provider = createProvider(endpoint('openrouter', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    const { text, chunks } = await drain(provider.streamCompletion({ model: 'm', messages: [{ role: 'user', content: 'x' }] }));
    expect(text).toBe('ok');
    expectWellFormed(chunks);
  });

  it('surfaces DeepSeek reasoning_content separately from the answer', async () => {
    const body = sse([
      { data: { choices: [{ delta: { reasoning_content: 'thinking…' } }] } },
      { data: { choices: [{ delta: { content: 'answer' }, finish_reason: 'stop' }] } },
      { data: '[DONE]' },
    ]);
    const server = await startSseServer({ '/chat/completions': { body } });
    closeServer = server.close;
    const provider = createProvider(endpoint('deepseek', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    const { text, reasoning } = await drain(provider.streamCompletion({ model: 'deepseek-reasoner', messages: [{ role: 'user', content: 'x' }] }));
    expect(reasoning).toBe('thinking…');
    expect(text).toBe('answer');
  });

  it('reads Groq usage from x_groq and uses max_tokens for non-OpenAI dialects', async () => {
    const body = sse([
      { data: { choices: [{ delta: { content: 'hey' } }] } },
      { data: { choices: [{ delta: {}, finish_reason: 'length' }], x_groq: { usage: { prompt_tokens: 5, completion_tokens: 9 } } } },
      { data: '[DONE]' },
    ]);
    const server = await startSseServer({ '/chat/completions': { body } });
    closeServer = server.close;
    const provider = createProvider(endpoint('groq', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    const { chunks } = await drain(
      provider.streamCompletion({ model: 'm', messages: [{ role: 'user', content: 'x' }], maxOutputTokens: 50 }),
    );
    expect(chunks.find((c) => c.type === 'usage')).toMatchObject({ usage: { inputTokens: 5, outputTokens: 9 } });
    expect(chunks.at(-1)).toMatchObject({ type: 'done', finishReason: 'length' });
    const sent = JSON.parse(server.requests[0]!.body);
    expect(sent.max_tokens).toBe(50);
    expect(sent.stream_options).toBeUndefined();
  });

  it('raises instead of presenting a truncated stream as complete', async () => {
    const body = sse([{ data: { choices: [{ delta: { content: 'partial ans' } }] } }]);
    const server = await startSseServer({ '/chat/completions': { body } });
    closeServer = server.close;
    const provider = createProvider(endpoint('custom', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => null });
    await expect(drain(provider.streamCompletion({ model: 'm', messages: [{ role: 'user', content: 'x' }] }))).rejects.toMatchObject({
      kind: 'network',
    });
  });

  it('raises on an error object in the middle of the stream', async () => {
    const body = sse([
      { data: { choices: [{ delta: { content: 'a' } }] } },
      { data: { error: { message: 'upstream provider failed' } } },
    ]);
    const server = await startSseServer({ '/chat/completions': { body } });
    closeServer = server.close;
    const provider = createProvider(endpoint('openrouter', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    await expect(drain(provider.streamCompletion({ model: 'm', messages: [{ role: 'user', content: 'x' }] }))).rejects.toThrow(
      /upstream provider failed/,
    );
  });

  it('classifies 401s as auth errors and redacts echoed keys', async () => {
    const server = await startSseServer({
      '/chat/completions': {
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } }),
      },
    });
    closeServer = server.close;
    const provider = createProvider(endpoint('xai', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    const err = await drain(provider.streamCompletion({ model: 'm', messages: [{ role: 'user', content: 'x' }] })).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.kind).toBe('auth');
    expect(err.message).not.toContain(KEY);
    expect(err.userMessage).not.toContain(KEY);
  });

  it('refuses to send without a key for providers that need one', async () => {
    const provider = createProvider(endpoint('openai', 'http://127.0.0.1:9'), { fetch: nodeFetch, getApiKey: async () => null });
    await expect(drain(provider.streamCompletion({ model: 'm', messages: [{ role: 'user', content: 'x' }] }))).rejects.toMatchObject({
      kind: 'auth',
    });
  });

  it('checks an OpenRouter key against /key, since its model list is public', async () => {
    const server = await startSseServer({
      '/key': { status: 401, contentType: 'application/json', body: '{"error":{"message":"No auth credentials found","code":401}}' },
      '/models': { contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'openai/gpt-6-sol' }] }) },
    });
    closeServer = server.close;
    const or = createProvider(endpoint('openrouter', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => 'sk-or-v1-typo' });
    await expect(or.listModels()).rejects.toMatchObject({ kind: 'auth', status: 401 });
  });

  it('lists models with OpenRouter pricing converted to $/1M tokens and filters non-chat models', async () => {
    const server = await startSseServer({
      '/key': { contentType: 'application/json', body: '{"data":{"label":"sk-or-v1-…"}}' },
      '/models': {
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            { id: 'openai/gpt-6-sol', name: 'GPT-6 Sol', context_length: 1050000, pricing: { prompt: '0.000002', completion: '0.00001' } },
            { id: 'x/embed', name: 'emb' },
          ],
        }),
      },
    });
    closeServer = server.close;
    const or = createProvider(endpoint('openrouter', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    const models = await or.listModels();
    expect(models[0]).toMatchObject({ id: 'openai/gpt-6-sol', contextWindow: 1050000, price: { input: 2, output: 10 } });

    const oa = createProvider(endpoint('openai', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    server.requests.length = 0;
    const filtered = await oa.listModels();
    expect(filtered.map((m) => m.id)).toEqual(['openai/gpt-6-sol']);
  });

  it('uses the static model list for Perplexity without a network call', async () => {
    const provider = createProvider(endpoint('perplexity', 'http://127.0.0.1:9'), { fetch: nodeFetch, getApiKey: async () => KEY });
    expect((await provider.listModels()).map((m) => m.id)).toContain('sonar');
  });
});

describe('Anthropic adapter', () => {
  const anthropicStream = sse([
    {
      event: 'message_start',
      data: { type: 'message_start', message: { id: 'msg_1', usage: { input_tokens: 20, cache_read_input_tokens: 100, output_tokens: 1 } } },
    },
    { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } } },
    { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Counting.' } } },
    { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
    { event: 'ping', data: { type: 'ping' } },
    { event: 'content_block_start', data: { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } } },
    { event: 'content_block_delta', data: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Héllo ' } } },
    { event: 'content_block_delta', data: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'wörld 🌍' } } },
    { event: 'content_block_stop', data: { type: 'content_block_stop', index: 1 } },
    { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 15 } } },
    { event: 'message_stop', data: { type: 'message_stop' } },
  ]);

  it('retries once at the output cap an older model reports', async () => {
    let calls = 0;
    const server = await startSseServer({
      '/v1/messages': () =>
        ++calls === 1
          ? {
              status: 400,
              contentType: 'application/json',
              body: '{"type":"error","error":{"type":"invalid_request_error","message":"max_tokens: 64000 > 4096, which is the maximum allowed number of output tokens for claude-3-haiku-20240307"}}',
            }
          : { body: anthropicStream },
    });
    closeServer = server.close;
    const provider = createProvider(endpoint('anthropic', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    const { text } = await drain(provider.streamCompletion({ model: 'claude-3-haiku-20240307', messages: [{ role: 'user', content: 'hi' }] }));
    expect(text.length).toBeGreaterThan(0);
    expect(server.requests.map((r) => JSON.parse(r.body).max_tokens)).toEqual([64000, 4096]);
  });

  it('streams text and thinking with usage, sending current-API request shape', async () => {
    const server = await startSseServer({ '/v1/messages': { body: anthropicStream } });
    closeServer = server.close;
    const provider = createProvider(endpoint('anthropic', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    const { chunks, text, reasoning } = await drain(
      provider.streamCompletion({
        model: 'claude-opus-5',
        systemPrompt: 'Be brief.',
        messages: [{ role: 'user', content: 'hi' }],
        temperature: 0.3,
      }),
    );
    expect(text).toBe('Héllo wörld 🌍');
    expect(reasoning).toBe('Counting.');
    expectWellFormed(chunks);
    expect(chunks.find((c) => c.type === 'usage')).toMatchObject({
      usage: { inputTokens: 120, outputTokens: 15, cachedInputTokens: 100 },
    });

    const req = server.requests[0]!;
    expect(req.headers['x-api-key']).toBe(KEY);
    expect(req.headers['anthropic-version']).toBe('2023-06-01');
    expect(req.headers['anthropic-beta']).toBe('server-side-fallback-2026-07-01');
    const body = JSON.parse(req.body);
    expect(body.system).toBe('Be brief.');
    expect(body.max_tokens).toBe(64000);
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(body.fallbacks).toBe('default');
    // Current Claude models 400 on sampling params — never sent.
    expect(body.temperature).toBeUndefined();
  });

  it('maps refusals and does not send fallbacks/thinking for models that lack them', async () => {
    const body = sse([
      { event: 'message_start', data: { type: 'message_start', message: { usage: { input_tokens: 3 } } } },
      { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'refusal' }, usage: { output_tokens: 0 } } },
      { event: 'message_stop', data: { type: 'message_stop' } },
    ]);
    const server = await startSseServer({ '/v1/messages': { body } });
    closeServer = server.close;
    const provider = createProvider(endpoint('anthropic', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    const { chunks } = await drain(
      provider.streamCompletion({ model: 'claude-haiku-4-5', messages: [{ role: 'user', content: 'x' }], temperature: 0.5 }),
    );
    expect(chunks.at(-1)).toMatchObject({ type: 'done', finishReason: 'refusal' });
    const sent = JSON.parse(server.requests[0]!.body);
    expect(sent.thinking).toBeUndefined();
    expect(sent.fallbacks).toBeUndefined();
    expect(sent.temperature).toBe(0.5);
    expect(server.requests[0]!.headers['anthropic-beta']).toBeUndefined();
  });

  it('raises typed errors from in-stream error events', async () => {
    const body = sse([
      { event: 'message_start', data: { type: 'message_start', message: { usage: { input_tokens: 3 } } } },
      { event: 'error', data: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } },
    ]);
    const server = await startSseServer({ '/v1/messages': { body } });
    closeServer = server.close;
    const provider = createProvider(endpoint('anthropic', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    await expect(drain(provider.streamCompletion({ model: 'claude-sonnet-5', messages: [{ role: 'user', content: 'x' }] }))).rejects.toMatchObject({
      kind: 'overloaded',
      retryable: true,
    });
  });
});

describe('Gemini adapter', () => {
  it('separates thought parts, maps roles, and bills thinking tokens as output', async () => {
    const body = sse([
      { data: { candidates: [{ content: { role: 'model', parts: [{ text: 'hmm', thought: true }] } }] } },
      { data: { candidates: [{ content: { role: 'model', parts: [{ text: 'Bonjour' }] } }] } },
      {
        data: {
          candidates: [{ content: { role: 'model', parts: [{ text: ' à tous' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 4, thoughtsTokenCount: 6, cachedContentTokenCount: 2 },
        },
      },
    ]);
    const server = await startSseServer({ '/v1beta/models/gemini-3.8-flash:streamGenerateContent': { body } });
    closeServer = server.close;
    const provider = createProvider(endpoint('google', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    const { chunks, text, reasoning } = await drain(
      provider.streamCompletion({
        model: 'gemini-3.8-flash',
        systemPrompt: 'sys',
        messages: [
          { role: 'user', content: 'a' },
          { role: 'assistant', content: 'b' },
          { role: 'user', content: 'c' },
        ],
      }),
    );
    expect(text).toBe('Bonjour à tous');
    expect(reasoning).toBe('hmm');
    expectWellFormed(chunks);
    expect(chunks.find((c) => c.type === 'usage')).toMatchObject({
      usage: { inputTokens: 11, outputTokens: 10, cachedInputTokens: 2, reasoningTokens: 6 },
    });
    const req = server.requests[0]!;
    expect(req.url).toContain('alt=sse');
    expect(req.url).not.toContain('key=');
    expect(req.headers['x-goog-api-key']).toBe(KEY);
    const sent = JSON.parse(req.body);
    expect(sent.contents.map((c: { role: string }) => c.role)).toEqual(['user', 'model', 'user']);
    expect(sent.systemInstruction).toEqual({ parts: [{ text: 'sys' }] });
    expect(sent.generationConfig.thinkingConfig).toEqual({ includeThoughts: true });
  });

  it('reports safety blocks as content_filter', async () => {
    const body = sse([{ data: { promptFeedback: { blockReason: 'SAFETY' } } }]);
    const server = await startSseServer({ '/v1beta/models/gemini-3.8-flash:streamGenerateContent': { body } });
    closeServer = server.close;
    const provider = createProvider(endpoint('google', server.baseUrl), { fetch: nodeFetch, getApiKey: async () => KEY });
    const { chunks } = await drain(provider.streamCompletion({ model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'x' }] }));
    expect(chunks.at(-1)).toMatchObject({ type: 'done', finishReason: 'content_filter' });
  });
});
