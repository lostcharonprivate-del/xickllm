import { PROVIDERS } from './catalog';
import { ProviderError, streamError } from './errors';
import { getJson, joinUrl, num, openStream, parseJson, sequence, truncatedStreamError, type UnsequencedChunk } from './http';
import { readSSE } from './sse';
import type { EndpointConfig, FinishReason, NormalizedChatRequest, Provider, ProviderDeps, RemoteModel } from './types';

/** Gemini 2.5+ can stream thought summaries; older models reject the field. */
export function supportsThoughts(model: string): boolean {
  return /gemini-(?:2\.5|[3-9])/.test(model);
}

export class GeminiStreamState {
  private finishReason: FinishReason | null = null;
  private usage: { input: number; output: number; cached: number; thoughts: number } | null = null;

  constructor(
    private readonly providerDisplayName: string,
    private readonly secrets: readonly (string | null | undefined)[] = [],
  ) {}

  handle(data: string): UnsequencedChunk[] {
    const json = parseJson(data, this.providerDisplayName, this.secrets) as Record<string, unknown>;
    if (json.error) {
      throw streamError(json.error as { message?: unknown; code?: unknown; status?: unknown }, this.providerDisplayName, this.secrets);
    }
    const out: UnsequencedChunk[] = [];
    const feedback = json.promptFeedback as { blockReason?: string } | undefined;
    if (feedback?.blockReason) this.finishReason = 'content_filter';

    const candidate = (json.candidates as Record<string, unknown>[] | undefined)?.[0];
    if (candidate) {
      const parts = ((candidate.content as Record<string, unknown> | undefined)?.parts ?? []) as Record<string, unknown>[];
      for (const part of parts) {
        if (typeof part.text !== 'string' || part.text.length === 0) continue;
        out.push(part.thought === true ? { type: 'reasoning', text: part.text } : { type: 'text', text: part.text });
      }
      if (typeof candidate.finishReason === 'string') this.finishReason = mapFinish(candidate.finishReason);
    }
    // usageMetadata is cumulative; the last one wins.
    const u = json.usageMetadata as Record<string, unknown> | undefined;
    if (u) {
      this.usage = {
        input: num(u.promptTokenCount),
        output: num(u.candidatesTokenCount),
        cached: num(u.cachedContentTokenCount),
        thoughts: num(u.thoughtsTokenCount),
      };
    }
    return out;
  }

  finish(): UnsequencedChunk[] {
    if (this.finishReason === null) throw truncatedStreamError(this.providerDisplayName);
    const out: UnsequencedChunk[] = [];
    if (this.usage) {
      out.push({
        type: 'usage',
        usage: {
          inputTokens: this.usage.input,
          // Thinking tokens are billed as output.
          outputTokens: this.usage.output + this.usage.thoughts,
          ...(this.usage.cached ? { cachedInputTokens: this.usage.cached } : {}),
          ...(this.usage.thoughts ? { reasoningTokens: this.usage.thoughts } : {}),
        },
      });
    }
    out.push({ type: 'done', finishReason: this.finishReason });
    return out;
  }
}

function mapFinish(reason: string): FinishReason {
  switch (reason) {
    case 'STOP':
      return 'stop';
    case 'MAX_TOKENS':
      return 'length';
    case 'SAFETY':
    case 'RECITATION':
    case 'BLOCKLIST':
    case 'PROHIBITED_CONTENT':
    case 'SPII':
    case 'IMAGE_SAFETY':
      return 'content_filter';
    case 'MALFORMED_FUNCTION_CALL':
      return 'tool_calls';
    default:
      return 'unknown';
  }
}

export function createGoogleProvider(endpoint: EndpointConfig, deps: ProviderDeps): Provider {
  const name = endpoint.displayName;

  // Header, not the `?key=` query param, so the key never lands in URL logs.
  const buildHeaders = (apiKey: string | null): Record<string, string> => (apiKey ? { 'x-goog-api-key': apiKey } : {});

  async function* stream(request: NormalizedChatRequest): AsyncGenerator<UnsequencedChunk> {
    const apiKey = await deps.getApiKey();
    if (!apiKey) throw new ProviderError({ kind: 'auth', message: 'No API key saved.', providerDisplayName: name });

    const generationConfig: Record<string, unknown> = {};
    if (request.temperature !== undefined) generationConfig.temperature = request.temperature;
    if (request.maxOutputTokens) generationConfig.maxOutputTokens = request.maxOutputTokens;
    if (supportsThoughts(request.model)) generationConfig.thinkingConfig = { includeThoughts: true };

    const contents = request.messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    const body: Record<string, unknown> = { contents, generationConfig };
    const model = request.model.replace(/^models\//, '');
    if (request.systemPrompt) {
      // Gemma models on the Gemini API reject systemInstruction ("Developer instruction is not
      // enabled"), so for them the instructions lead the first user turn instead.
      const first = /^gemma/i.test(model) ? contents.find((c) => c.role === 'user') : undefined;
      if (first) first.parts[0] = { text: `${request.systemPrompt}\n\n${first.parts[0]!.text}` };
      else body.systemInstruction = { parts: [{ text: request.systemPrompt }] };
    }
    const responseBody = await openStream({
      fetch: deps.fetch,
      url: joinUrl(endpoint.baseUrl, `/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`),
      headers: buildHeaders(apiKey),
      body,
      signal: request.signal,
      providerDisplayName: name,
    });
    const state = new GeminiStreamState(name, [apiKey]);
    for await (const event of readSSE(responseBody, request.signal)) {
      yield* state.handle(event.data);
    }
    yield* state.finish();
  }

  return {
    id: 'google',
    instanceId: endpoint.instanceId,
    displayName: name,
    baseUrl: endpoint.baseUrl,
    requiresApiKey: PROVIDERS.google.requiresApiKey,
    buildHeaders,
    streamCompletion: (request) => sequence(stream(request)),
    async listModels(signal) {
      const apiKey = await deps.getApiKey();
      const json = await getJson<{ models?: Record<string, unknown>[] }>({
        fetch: deps.fetch,
        url: joinUrl(endpoint.baseUrl, '/v1beta/models?pageSize=1000'),
        headers: buildHeaders(apiKey),
        signal,
        providerDisplayName: name,
      });
      return (json.models ?? [])
        .filter((m) => {
          const methods = m.supportedGenerationMethods;
          return Array.isArray(methods) && methods.includes('generateContent') && typeof m.name === 'string';
        })
        .map((m): RemoteModel => {
          const id = (m.name as string).replace(/^models\//, '');
          return {
            id,
            label: typeof m.displayName === 'string' ? m.displayName : id,
            contextWindow: num(m.inputTokenLimit) || undefined,
          };
        })
        .filter((m) => !/embedding|aqa|imagen|veo|tts|image/i.test(m.id));
    },
  };
}
