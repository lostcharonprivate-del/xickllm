import { PROVIDERS } from './catalog';
import { ProviderError, streamError } from './errors';
import { getJson, joinUrl, num, openStream, parseJson, sequence, truncatedStreamError, type UnsequencedChunk } from './http';
import { readSSE } from './sse';
import type { EndpointConfig, FinishReason, NormalizedChatRequest, Provider, ProviderDeps, RemoteModel } from './types';

const ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_MAX_TOKENS = 64_000;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/**
 * Current Claude models reject sampling params (temperature/top_p) with a 400; only the
 * 4.6-and-earlier generations accept them.
 */
export function acceptsSampling(model: string): boolean {
  return /claude-(?:3|haiku-4|sonnet-4-[0-6]|opus-4-[0-6])(?:\D|$)/.test(model);
}

/**
 * Adaptive thinking with summarized display streams readable reasoning instead of a long
 * silent pause. Haiku 4.5 and older use a different thinking API, so they get none.
 */
export function thinkingParam(model: string): { type: 'adaptive'; display: 'summarized' } | undefined {
  return /claude-(?:fable-5|mythos-5|opus-5|sonnet-5|opus-4-[678]|sonnet-4-6)/.test(model)
    ? { type: 'adaptive', display: 'summarized' }
    : undefined;
}

/** Server-side refusal fallbacks: on a policy decline, the API re-runs on a fallback model in the same call. */
export function usesRefusalFallback(model: string): boolean {
  return model === 'claude-fable-5-1' || model === 'claude-opus-5';
}

export class AnthropicStreamState {
  private finishReason: FinishReason | null = null;
  private stopped = false;
  private inputTokens = 0;
  private cachedInputTokens = 0;
  private outputTokens = 0;

  constructor(
    private readonly providerDisplayName: string,
    private readonly secrets: readonly (string | null | undefined)[] = [],
  ) {}

  get isStopped() {
    return this.stopped;
  }

  handle(eventType: string, data: string): UnsequencedChunk[] {
    const json = parseJson(data, this.providerDisplayName, this.secrets) as Record<string, unknown>;
    const type = (json.type as string | undefined) ?? eventType;
    switch (type) {
      case 'message_start': {
        const usage = ((json.message as Record<string, unknown> | undefined)?.usage ?? {}) as Record<string, unknown>;
        const cacheRead = num(usage.cache_read_input_tokens);
        const cacheWrite = num(usage.cache_creation_input_tokens);
        this.cachedInputTokens = cacheRead;
        this.inputTokens = num(usage.input_tokens) + cacheRead + cacheWrite;
        this.outputTokens = num(usage.output_tokens);
        return [];
      }
      case 'content_block_delta': {
        const delta = (json.delta ?? {}) as Record<string, unknown>;
        if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
          return [{ type: 'text', text: delta.text }];
        }
        if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
          return [{ type: 'reasoning', text: delta.thinking }];
        }
        return [];
      }
      case 'message_delta': {
        const delta = (json.delta ?? {}) as Record<string, unknown>;
        if (typeof delta.stop_reason === 'string') this.finishReason = mapStop(delta.stop_reason);
        const usage = (json.usage ?? {}) as Record<string, unknown>;
        if (typeof usage.output_tokens === 'number') this.outputTokens = usage.output_tokens;
        return [];
      }
      case 'message_stop':
        this.stopped = true;
        return [];
      case 'error':
        // Typed like the HTTP error it stands for (invalid_request_error, overloaded_error, …).
        throw streamError((json.error ?? {}) as { type?: unknown; message?: unknown }, this.providerDisplayName, this.secrets);
      default:
        return []; // ping, content_block_start/stop, fallback blocks
    }
  }

  finish(): UnsequencedChunk[] {
    if (!this.stopped && this.finishReason === null) throw truncatedStreamError(this.providerDisplayName);
    return [
      {
        type: 'usage',
        usage: {
          inputTokens: this.inputTokens,
          outputTokens: this.outputTokens,
          ...(this.cachedInputTokens ? { cachedInputTokens: this.cachedInputTokens } : {}),
        },
      },
      { type: 'done', finishReason: this.finishReason ?? 'stop' },
    ];
  }
}

function mapStop(reason: string): FinishReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
    case 'pause_turn':
      return 'stop';
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return 'length';
    case 'refusal':
      return 'refusal';
    case 'tool_use':
      return 'tool_calls';
    default:
      return 'unknown';
  }
}

export function createAnthropicProvider(endpoint: EndpointConfig, deps: ProviderDeps): Provider {
  const name = endpoint.displayName;

  const buildHeaders = (apiKey: string | null): Record<string, string> => ({
    ...(apiKey ? { 'x-api-key': apiKey } : {}),
    'anthropic-version': ANTHROPIC_VERSION,
  });

  async function* stream(request: NormalizedChatRequest): AsyncGenerator<UnsequencedChunk> {
    const apiKey = await deps.getApiKey();
    if (!apiKey) throw new ProviderError({ kind: 'auth', message: 'No API key saved.', providerDisplayName: name });

    const body: Record<string, unknown> = {
      model: request.model,
      max_tokens: request.maxOutputTokens ?? DEFAULT_MAX_TOKENS,
      messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
      stream: true,
    };
    if (request.systemPrompt) body.system = request.systemPrompt;
    if (request.temperature !== undefined && acceptsSampling(request.model)) body.temperature = request.temperature;
    const thinking = thinkingParam(request.model);
    if (thinking) body.thinking = thinking;

    const headers = buildHeaders(apiKey);
    if (usesRefusalFallback(request.model)) {
      body.fallbacks = 'default';
      headers['anthropic-beta'] = FALLBACK_BETA;
    }

    const open = () =>
      openStream({ fetch: deps.fetch, url: joinUrl(endpoint.baseUrl, '/v1/messages'), headers, body, signal: request.signal, providerDisplayName: name });
    let responseBody: ReadableStream<Uint8Array>;
    try {
      responseBody = await open();
    } catch (err) {
      // Older models cap output below the default ("max_tokens: 64000 > 32000"); the request was
      // rejected before any output, so retry once at the cap the API reported.
      const cap = err instanceof ProviderError && err.status === 400 ? /max_tokens: \d+ > (\d+)/.exec(err.message)?.[1] : undefined;
      if (!cap || request.maxOutputTokens !== undefined) throw err;
      body.max_tokens = Number(cap);
      responseBody = await open();
    }
    const state = new AnthropicStreamState(name, [apiKey]);
    for await (const event of readSSE(responseBody, request.signal)) {
      yield* state.handle(event.event, event.data);
      if (state.isStopped) break;
    }
    yield* state.finish();
  }

  return {
    id: 'anthropic',
    instanceId: endpoint.instanceId,
    displayName: name,
    baseUrl: endpoint.baseUrl,
    requiresApiKey: PROVIDERS.anthropic.requiresApiKey,
    buildHeaders,
    streamCompletion: (request) => sequence(stream(request)),
    async listModels(signal) {
      const apiKey = await deps.getApiKey();
      const json = await getJson<{ data?: Record<string, unknown>[] }>({
        fetch: deps.fetch,
        url: joinUrl(endpoint.baseUrl, '/v1/models?limit=1000'),
        headers: buildHeaders(apiKey),
        signal,
        providerDisplayName: name,
      });
      return (json.data ?? [])
        .filter((m) => typeof m.id === 'string')
        .map(
          (m): RemoteModel => ({
            id: m.id as string,
            label: typeof m.display_name === 'string' ? m.display_name : (m.id as string),
            contextWindow: num(m.max_input_tokens) || undefined,
          }),
        );
    },
  };
}
