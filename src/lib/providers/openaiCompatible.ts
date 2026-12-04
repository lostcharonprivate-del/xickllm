import { APP_NAME } from '@/config/brand';

import { PROVIDERS } from './catalog';
import { ProviderError, streamError } from './errors';
import { getJson, joinUrl, num, openStream, parseJson, sequence, truncatedStreamError, type UnsequencedChunk } from './http';
import { readSSE } from './sse';
import type {
  EndpointConfig,
  FinishReason,
  NormalizedChatRequest,
  Provider,
  ProviderDeps,
  ProviderKind,
  RemoteModel,
  TokenUsage,
} from './types';

/**
 * One adapter for every OpenAI chat-completions dialect: OpenAI, xAI, Mistral, DeepSeek, Groq,
 * Perplexity, OpenRouter, and custom endpoints (Ollama / LM Studio on a Mac over LAN).
 * The per-provider differences are data, not branches in the UI.
 */
export interface OpenAIDialect {
  /** OpenAI's current models reject `max_tokens`. */
  maxTokensParam: 'max_tokens' | 'max_completion_tokens';
  /** Whether to send `stream_options.include_usage`. Some servers reject unknown fields. */
  streamUsageOption: boolean;
  /** Path of the model list, or null when the provider has none. */
  modelsPath: string | null;
  chatPath: string;
  /** A content-free authenticated GET that fails for a bad key, when the model list doesn't. */
  keyCheckPath?: string;
  extraHeaders?: Record<string, string>;
  filterModel?: (id: string) => boolean;
}

const OPENAI_NON_CHAT = /embed|whisper|tts|dall-e|davinci|babbage|moderation|realtime|transcribe|image|audio|sora|search-api/i;

export const DIALECTS: Record<Exclude<ProviderKind, 'anthropic' | 'google'>, OpenAIDialect> = {
  openai: {
    maxTokensParam: 'max_completion_tokens',
    streamUsageOption: true,
    modelsPath: '/models',
    chatPath: '/chat/completions',
    filterModel: (id) => !OPENAI_NON_CHAT.test(id),
  },
  xai: {
    maxTokensParam: 'max_tokens',
    streamUsageOption: true,
    modelsPath: '/models',
    chatPath: '/chat/completions',
    filterModel: (id) => !/image|imagine|video|embed/i.test(id),
  },
  mistral: {
    maxTokensParam: 'max_tokens',
    streamUsageOption: false, // Mistral rejects unknown fields; it reports usage in the last chunk anyway
    modelsPath: '/models',
    chatPath: '/chat/completions',
    filterModel: (id) => !/embed|moderation|ocr/i.test(id),
  },
  deepseek: {
    maxTokensParam: 'max_tokens',
    streamUsageOption: true,
    modelsPath: '/models',
    chatPath: '/chat/completions',
  },
  groq: {
    maxTokensParam: 'max_tokens',
    streamUsageOption: false, // usage arrives in `x_groq.usage`
    modelsPath: '/models',
    chatPath: '/chat/completions',
    filterModel: (id) => !/whisper|tts|guard|playai/i.test(id),
  },
  perplexity: {
    maxTokensParam: 'max_tokens',
    streamUsageOption: false,
    modelsPath: null,
    chatPath: '/chat/completions',
  },
  openrouter: {
    maxTokensParam: 'max_tokens',
    streamUsageOption: true,
    modelsPath: '/models',
    chatPath: '/chat/completions',
    // OpenRouter's model list is public, so it would accept any key; /key returns 401 for a bad one.
    keyCheckPath: '/key',
  },
  custom: {
    maxTokensParam: 'max_tokens',
    streamUsageOption: false,
    modelsPath: '/models',
    chatPath: '/chat/completions',
    // Ollama and LM Studio list their embedding and reranker models too; they can't chat.
    filterModel: (id) => !/embed|rerank|(^|[/:_-])(bge|e5|gte)-|all-minilm/i.test(id),
  },
};

/** Stateful translation of one OpenAI-dialect stream into normalized chunks. */
export class OpenAIStreamState {
  finishReason: FinishReason | null = null;
  sawDone = false;
  private lastUsage: TokenUsage | null = null;

  constructor(
    private readonly providerDisplayName: string,
    /** Credentials sent with the request: an in-stream error that echoes them is redacted like an HTTP error. */
    private readonly secrets: readonly (string | null | undefined)[] = [],
  ) {}

  /** Returns chunks for one SSE `data:` payload. */
  handle(data: string): UnsequencedChunk[] {
    if (data.trim() === '[DONE]') {
      this.sawDone = true;
      return [];
    }
    const json = parseJson(data, this.providerDisplayName, this.secrets) as Record<string, unknown>;
    if (json.error) {
      // Classified like the HTTP error it stands for, keeping the provider's message (e.g.
      // OpenRouter's "Insufficient credits" or a context-length error).
      throw streamError(json.error as { message?: unknown; code?: unknown; type?: unknown }, this.providerDisplayName, this.secrets);
    }
    const out: UnsequencedChunk[] = [];
    const choices = Array.isArray(json.choices) ? (json.choices as Record<string, unknown>[]) : [];
    const choice = choices[0];
    if (choice) {
      const delta = (choice.delta ?? {}) as Record<string, unknown>;
      // DeepSeek: reasoning_content. OpenRouter / Groq / Ollama: reasoning.
      const reasoning = delta.reasoning_content ?? delta.reasoning;
      if (typeof reasoning === 'string' && reasoning.length > 0) out.push({ type: 'reasoning', text: reasoning });
      if (typeof delta.content === 'string' && delta.content.length > 0) out.push({ type: 'text', text: delta.content });
      if (typeof choice.finish_reason === 'string') this.finishReason = mapFinish(choice.finish_reason);
    }
    const usage = (json.usage ?? (json.x_groq as Record<string, unknown> | undefined)?.usage) as
      | Record<string, unknown>
      | undefined;
    if (usage && typeof usage === 'object') {
      const prompt = usage.prompt_tokens_details as Record<string, unknown> | undefined;
      const completion = usage.completion_tokens_details as Record<string, unknown> | undefined;
      const inputTokens = num(usage.prompt_tokens);
      const completionTokens = num(usage.completion_tokens);
      const reasoningTokens = num(completion?.reasoning_tokens);
      // OpenAI counts reasoning inside completion_tokens; xAI reports it next to them (total =
      // prompt + completion + reasoning). It's billed as output either way.
      const reasoningSeparate = reasoningTokens > 0 && num(usage.total_tokens) >= inputTokens + completionTokens + reasoningTokens;
      this.lastUsage = {
        inputTokens,
        outputTokens: reasoningSeparate ? completionTokens + reasoningTokens : completionTokens,
        cachedInputTokens: num(prompt?.cached_tokens) || undefined,
        reasoningTokens: reasoningTokens || undefined,
      };
    }
    return out;
  }

  finish(): UnsequencedChunk[] {
    if (!this.sawDone && this.finishReason === null) throw truncatedStreamError(this.providerDisplayName);
    const out: UnsequencedChunk[] = [];
    if (this.lastUsage) out.push({ type: 'usage', usage: this.lastUsage });
    out.push({ type: 'done', finishReason: this.finishReason ?? 'stop' });
    return out;
  }
}

function mapFinish(reason: string): FinishReason {
  switch (reason) {
    case 'stop':
    case 'end_turn':
    case 'eos':
      return 'stop';
    case 'length':
    case 'max_tokens':
      return 'length';
    case 'content_filter':
      return 'content_filter';
    case 'tool_calls':
    case 'function_call':
      return 'tool_calls';
    default:
      return 'unknown';
  }
}

export function createOpenAICompatibleProvider(endpoint: EndpointConfig, deps: ProviderDeps): Provider {
  const kind = endpoint.kind as keyof typeof DIALECTS;
  const dialect = DIALECTS[kind];
  const info = PROVIDERS[endpoint.kind];
  const name = endpoint.displayName;

  const buildHeaders = (apiKey: string | null): Record<string, string> => ({
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    ...(endpoint.kind === 'openrouter' ? { 'X-Title': APP_NAME } : {}),
    ...dialect.extraHeaders,
  });

  async function* stream(request: NormalizedChatRequest): AsyncGenerator<UnsequencedChunk> {
    const apiKey = await deps.getApiKey();
    if (info.requiresApiKey && !apiKey) {
      throw new ProviderError({ kind: 'auth', message: 'No API key saved.', providerDisplayName: name });
    }
    const messages = [
      ...(request.systemPrompt ? [{ role: 'system', content: request.systemPrompt }] : []),
      ...request.messages.map((m) => ({ role: m.role, content: m.content })),
    ];
    const body: Record<string, unknown> = { model: request.model, messages, stream: true };
    if (dialect.streamUsageOption) body.stream_options = { include_usage: true };
    if (request.maxOutputTokens) body[dialect.maxTokensParam] = request.maxOutputTokens;
    if (request.temperature !== undefined) body.temperature = request.temperature;

    const responseBody = await openStream({
      fetch: deps.fetch,
      url: joinUrl(endpoint.baseUrl, dialect.chatPath),
      headers: buildHeaders(apiKey),
      body,
      signal: request.signal,
      providerDisplayName: name,
    });
    const state = new OpenAIStreamState(name, [apiKey]);
    for await (const event of readSSE(responseBody, request.signal)) {
      yield* state.handle(event.data);
      if (state.sawDone) break;
    }
    yield* state.finish();
  }

  return {
    id: endpoint.kind,
    instanceId: endpoint.instanceId,
    displayName: name,
    baseUrl: endpoint.baseUrl,
    requiresApiKey: info.requiresApiKey,
    buildHeaders,
    streamCompletion: (request) => sequence(stream(request)),
    async listModels(signal) {
      if (!dialect.modelsPath) return info.staticModels ?? [];
      const apiKey = await deps.getApiKey();
      if (dialect.keyCheckPath) {
        await getJson({ fetch: deps.fetch, url: joinUrl(endpoint.baseUrl, dialect.keyCheckPath), headers: buildHeaders(apiKey), signal, providerDisplayName: name });
      }
      const json = await getJson<{ data?: Record<string, unknown>[] }>({
        fetch: deps.fetch,
        url: joinUrl(endpoint.baseUrl, dialect.modelsPath),
        headers: buildHeaders(apiKey),
        signal,
        providerDisplayName: name,
      });
      const rows = Array.isArray(json.data) ? json.data : [];
      return rows
        .map((m): RemoteModel | null => {
          const id = typeof m.id === 'string' ? m.id : null;
          if (!id || (dialect.filterModel && !dialect.filterModel(id))) return null;
          const pricing = m.pricing as Record<string, unknown> | undefined;
          const input = Number(pricing?.prompt);
          const output = Number(pricing?.completion);
          const cached = Number(pricing?.input_cache_read);
          return {
            id,
            label: typeof m.name === 'string' ? m.name : id,
            contextWindow: num(m.context_length) || num(m.context_window) || undefined,
            // OpenRouter's router models (openrouter/auto) carry -1 sentinels: unknown, not a refund.
            ...(pricing && Number.isFinite(input) && Number.isFinite(output) && input >= 0 && output >= 0
              ? {
                  price: {
                    input: input * 1e6,
                    output: output * 1e6,
                    ...(Number.isFinite(cached) && cached >= 0 ? { cachedInput: cached * 1e6 } : {}),
                  },
                }
              : {}),
          };
        })
        .filter((m): m is RemoteModel => m !== null)
        .sort((a, b) => a.id.localeCompare(b.id));
    },
  };
}
