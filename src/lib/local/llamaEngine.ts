import { initLlama, type LlamaContext, type TokenData } from 'llama.rn';

import { estimateTokens } from '@/lib/chat/tokens';
import { createAsyncQueue, Mutex } from '@/lib/chat/turnQueue';
import { ProviderError } from '@/lib/providers/errors';
import { sequence, type UnsequencedChunk } from '@/lib/providers/http';
import { abortError } from '@/lib/providers/sse';
import type { FinishReason, NormalizedChatChunk, NormalizedChatRequest } from '@/lib/providers/types';

import { diffCumulative } from './cumulative';

const DISPLAY = 'On device';

export interface LoadOptions {
  modelId: string;
  uri: string;
  contextTokens: number;
}

/**
 * The single on-device inference context. llama.cpp holds one model in memory at a time and
 * runs one completion at a time; both are enforced here so the UI can't race it.
 */
class LocalEngine {
  private context: LlamaContext | null = null;
  private loaded: LoadOptions | null = null;
  private readonly lock = new Mutex();
  private activeStop: (() => Promise<void>) | null = null;
  loadProgress: ((p: number) => void) | null = null;

  get loadedModelId(): string | null {
    return this.loaded?.modelId ?? null;
  }

  get isGenerating(): boolean {
    return this.activeStop !== null;
  }

  private async ensureLoaded(opts: LoadOptions): Promise<LlamaContext> {
    if (
      this.context &&
      this.loaded?.modelId === opts.modelId &&
      this.loaded.contextTokens === opts.contextTokens &&
      this.loaded.uri === opts.uri
    ) {
      return this.context;
    }
    await this.releaseUnlocked();
    try {
      this.context = await initLlama(
        {
          model: opts.uri.replace(/^file:\/\//, ''),
          n_ctx: opts.contextTokens,
          n_batch: 512,
          n_gpu_layers: 99, // Metal on Apple GPUs; ignored where unsupported
          use_mmap: true,
          use_mlock: false,
          flash_attn_type: 'auto',
          ctx_shift: false, // we fit history ourselves and tell the user; never shift silently
        },
        (p) => this.loadProgress?.(p),
      );
    } catch (err) {
      this.context = null;
      this.loaded = null;
      throw new ProviderError({
        kind: 'server',
        message: `Couldn’t load the model: ${(err as Error)?.message ?? String(err)}`,
        providerDisplayName: DISPLAY,
      });
    }
    this.loaded = opts;
    return this.context;
  }

  async countTokens(opts: LoadOptions, text: string): Promise<number> {
    return this.lock.run(async () => {
      try {
        const ctx = await this.ensureLoaded(opts);
        const { tokens } = await ctx.tokenize(text);
        return tokens.length;
      } catch {
        return estimateTokens(text);
      }
    });
  }

  /** A `streamCompletion` compatible with the cloud `Provider` contract. */
  stream(opts: LoadOptions & { thinking: boolean }): (request: NormalizedChatRequest) => AsyncIterable<NormalizedChatChunk> {
    return (request) => sequence(this.run(opts, request));
  }

  private async *run(opts: LoadOptions & { thinking: boolean }, request: NormalizedChatRequest): AsyncGenerator<UnsequencedChunk> {
    const queue = createAsyncQueue<UnsequencedChunk>();
    // Runs under the lock; the generator below drains the queue concurrently.
    const job = this.lock.run(async () => {
      if (request.signal?.aborted) throw abortError();
      const ctx = await this.ensureLoaded(opts);
      let content = '';
      let reasoning = '';
      const onToken = (data: TokenData) => {
        if (typeof data.content === 'string') {
          const step = diffCumulative(content, data.content);
          content = data.content;
          if (step.kind === 'append' && step.text) queue.push({ type: 'text', text: step.text });
          else if (step.kind === 'snapshot') queue.push({ type: 'snapshot', text: step.text });
        } else if (data.token) {
          content += data.token;
          queue.push({ type: 'text', text: data.token });
        }
        if (typeof data.reasoning_content === 'string') {
          const step = diffCumulative(reasoning, data.reasoning_content);
          reasoning = data.reasoning_content;
          if (step.kind === 'append' && step.text) queue.push({ type: 'reasoning', text: step.text });
        }
      };
      const onAbort = () => void ctx.stopCompletion();
      request.signal?.addEventListener('abort', onAbort);
      this.activeStop = () => ctx.stopCompletion();
      try {
        // Stop (or the background stop) can land while the model is still loading, before the
        // listener above existed.
        if (request.signal?.aborted) throw abortError();
        const result = await ctx.completion(
          {
            messages: [
              ...(request.systemPrompt ? [{ role: 'system', content: request.systemPrompt }] : []),
              ...request.messages.map((m) => ({ role: m.role, content: m.content })),
            ],
            jinja: true,
            enable_thinking: opts.thinking,
            reasoning_format: 'auto',
            n_predict: request.maxOutputTokens ?? 1024,
            temperature: request.temperature ?? 0.7,
            top_p: 0.95,
          },
          onToken,
        );
        if (request.signal?.aborted || result.interrupted) throw abortError();
        // The final parsed content is authoritative (the parser may hold back a partial tag).
        if (typeof result.content === 'string' && result.content !== content) {
          const step = diffCumulative(content, result.content);
          if (step.kind === 'append') queue.push({ type: 'text', text: step.text });
          else if (step.kind === 'snapshot') queue.push({ type: 'snapshot', text: step.text });
        }
        queue.push({
          type: 'usage',
          usage: { inputTokens: result.timings?.prompt_n ?? result.tokens_evaluated ?? 0, outputTokens: result.tokens_predicted ?? 0 },
        });
        const finish: FinishReason = result.context_full || result.stopped_limit ? 'length' : 'stop';
        queue.push({ type: 'done', finishReason: finish });
      } finally {
        request.signal?.removeEventListener('abort', onAbort);
        this.activeStop = null;
      }
    });
    job.then(
      () => queue.end(),
      (err) => queue.fail(err),
    );
    yield* queue.iterable;
  }

  /** Stops generation in progress (e.g. the app is moving to the background). */
  async stopActive(): Promise<void> {
    await this.activeStop?.();
  }

  /** Frees model memory. Waits for any generation to finish first. */
  async release(): Promise<void> {
    await this.lock.run(() => this.releaseUnlocked());
  }

  private async releaseUnlocked(): Promise<void> {
    const ctx = this.context;
    this.context = null;
    this.loaded = null;
    if (ctx) await ctx.release();
  }
}

export const localEngine = new LocalEngine();
