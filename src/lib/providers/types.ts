/**
 * The one internal contract every model backend implements — cloud adapters, LAN endpoints
 * and the on-device engine. The chat UI only ever sees `NormalizedChatChunk`s, so local and
 * cloud turns render through exactly the same path.
 */

export type ProviderKind =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'xai'
  | 'mistral'
  | 'deepseek'
  | 'groq'
  | 'perplexity'
  | 'openrouter'
  | 'custom';

export type ChatRole = 'user' | 'assistant';

export interface NormalizedMessage {
  role: ChatRole;
  content: string;
}

export interface NormalizedChatRequest {
  model: string;
  systemPrompt?: string;
  /** Oldest first. Must start with a user message. */
  messages: NormalizedMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

export type FinishReason =
  | 'stop'
  | 'length'
  | 'content_filter'
  | 'refusal'
  | 'tool_calls'
  | 'aborted'
  | 'unknown';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  /** Portion of `inputTokens` served from a provider-side prompt cache. */
  cachedInputTokens?: number;
  /** Portion of `outputTokens` spent on hidden reasoning. */
  reasoningTokens?: number;
}

/**
 * `seq` is assigned by the producer, strictly increasing from 0 within one stream. Consumers
 * assert on it so an out-of-order delta is a loud bug, never a silently scrambled reply.
 */
export type NormalizedChatChunk =
  | { type: 'text'; seq: number; text: string }
  | { type: 'reasoning'; seq: number; text: string }
  /** Replaces the whole visible text so far (engines that report cumulative text). */
  | { type: 'snapshot'; seq: number; text: string }
  | { type: 'usage'; seq: number; usage: TokenUsage }
  | { type: 'done'; seq: number; finishReason: FinishReason };

export interface RemoteModel {
  id: string;
  label: string;
  contextWindow?: number;
  /** USD per 1M tokens, when the provider publishes it in its model list (OpenRouter). */
  price?: { input: number; output: number; cachedInput?: number };
}

/** Minimal fetch surface shared by `expo/fetch` (device) and the WHATWG fetch in Node (tests). */
export interface FetchResponseLike {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
}
export type FetchLike = (
  url: string,
  init: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<FetchResponseLike>;

/** A configured endpoint. Non-secret — safe to persist in MMKV. */
export interface EndpointConfig {
  /** Stable id for this configuration; also keys the Keychain entry and the consent record. */
  instanceId: string;
  kind: ProviderKind;
  displayName: string;
  baseUrl: string;
}

export interface ProviderDeps {
  fetch: FetchLike;
  /** Reads the key from the Keychain at request time. The key is never held on a request object. */
  getApiKey: () => Promise<string | null>;
}

export interface Provider {
  id: ProviderKind;
  instanceId: string;
  displayName: string;
  baseUrl: string;
  requiresApiKey: boolean;
  buildHeaders(apiKey: string | null): Record<string, string>;
  streamCompletion(request: NormalizedChatRequest): AsyncIterable<NormalizedChatChunk>;
  /** Lists models. Used for connection tests — sends no conversation content. */
  listModels(signal?: AbortSignal): Promise<RemoteModel[]>;
}
