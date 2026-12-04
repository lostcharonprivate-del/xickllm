import type { AssistantMeta, Repo, TurnRows } from '@/lib/db/repo';
import { ThroughputMonitor } from '@/lib/local/cumulative';
import { ProviderError, toProviderError } from '@/lib/providers/errors';
import type { FinishReason, NormalizedChatChunk, NormalizedChatRequest, NormalizedMessage, ProviderKind, TokenUsage } from '@/lib/providers/types';
import { computeCostUSD, type ModelPrice } from '@/lib/usage/pricing';

import { describeDrop, fitContext } from './context';
import { estimateTokens } from './tokens';
import { TurnQueue } from './turnQueue';
import type { ChatMessage, Conversation } from './types';

/** Where one turn runs, fully resolved (routing, consent and confirmation already done). */
export interface TurnTarget {
  target: 'local' | 'cloud';
  providerKind: ProviderKind | 'local';
  endpointId: string | null;
  providerLabel: string;
  model: string;
  modelLabel: string;
  routeReason: string;
  stream: (request: NormalizedChatRequest) => AsyncIterable<NormalizedChatChunk>;
  /** null = no known price (cost shows as "price not set"). Local and LAN are {0, 0}. */
  price: ModelPrice | null;
  /** Local models only: window to fit history into, and the model's real tokenizer. */
  local?: { contextTokens: number; reserveForOutput: number; countTokens: (text: string) => Promise<number> };
}

export type ResolveResult = { ok: true; target: TurnTarget } | { ok: false; reason: 'declined' | 'unavailable'; message: string };

export type TurnEvent =
  | { type: 'queued'; conversationId: string; pending: string[] }
  | { type: 'started'; conversationId: string; rows: TurnRows; target: TurnTarget }
  | { type: 'delta'; conversationId: string; messageId: string; text: string; reasoning: string }
  | { type: 'throughput'; conversationId: string; tokensPerSecond: number; throttled: boolean }
  | { type: 'finished'; conversationId: string; messageId: string; status: ChatMessage['status'] }
  | { type: 'rejected'; conversationId: string; text: string; message: string };

export interface TurnRunnerDeps {
  repo: Repo;
  resolveTarget: (ctx: { conversation: Conversation; text: string; history: NormalizedMessage[] }) => Promise<ResolveResult>;
  defaultSystemPrompt: () => string;
  generation: () => { temperature?: number; maxOutputTokens?: number };
  onEvent: (event: TurnEvent) => void;
  now?: () => number;
  /** How often partial text is written to SQLite while streaming. */
  checkpointMs?: number;
  /**
   * Why on-device generation can't start right now (iOS forbids GPU work in the background), or
   * null. Checked as each local turn starts, so a queued turn never starts behind the user's back.
   */
  localUnavailable?: () => string | null;
}

/**
 * Oldest-first model history from stored messages: completed (or user-stopped) replies only,
 * notices excluded, consecutive same-role messages merged (e.g. after a failed reply) so every
 * provider receives a valid alternating transcript.
 */
export function buildHistory(messages: ChatMessage[]): NormalizedMessage[] {
  const out: NormalizedMessage[] = [];
  for (const m of messages) {
    if (m.role === 'event') continue;
    if (m.role === 'assistant' && !((m.status === 'complete' || m.status === 'stopped') && m.content.trim())) continue;
    const role = m.role;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n\n${m.content}`;
    else out.push({ role, content: m.content });
  }
  while (out[0]?.role === 'assistant') out.shift();
  return out;
}

export class TurnRunner {
  private readonly queue = new TurnQueue();
  private readonly active = new Map<string, AbortController>();
  private readonly stopReasons = new Map<string, string>();
  private readonly pending = new Map<string, string[]>();
  /** Bumped by cancel(): turns queued before it see the change and end without running. */
  private readonly epochs = new Map<string, number>();
  private readonly now: () => number;

  constructor(private readonly deps: TurnRunnerDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  /** Queues a user message. Resolves when its turn has finished (successfully or not). */
  send(conversationId: string, text: string): Promise<void> {
    const epoch = this.epoch(conversationId);
    const list = this.pending.get(conversationId) ?? [];
    list.push(text);
    this.pending.set(conversationId, list);
    this.emitQueued(conversationId);
    let dequeued = false;
    // The message stays listed as pending until its rows exist (model loading and consent can
    // take a while), so a sent message never visibly disappears.
    const dequeue = () => {
      if (dequeued) return;
      dequeued = true;
      if (this.epoch(conversationId) !== epoch) return; // cancel() already cleared the list
      this.pending.get(conversationId)?.shift();
      this.emitQueued(conversationId);
    };
    return this.queue.enqueue(conversationId, () => this.runNewTurn(conversationId, text, dequeue, epoch).finally(dequeue));
  }

  retry(conversationId: string, assistantMessageId: string): Promise<void> {
    const epoch = this.epoch(conversationId);
    return this.queue.enqueue(conversationId, () => this.runRetry(conversationId, assistantMessageId, epoch));
  }

  /**
   * For a chat that's being deleted: stops its reply and drops its queued messages, quietly (no
   * rejection notices). Turns already queued see the change and end without running.
   */
  cancel(conversationId: string): void {
    this.epochs.set(conversationId, this.epoch(conversationId) + 1);
    this.pending.delete(conversationId);
    this.emitQueued(conversationId);
    this.active.get(conversationId)?.abort();
  }

  /**
   * Stops the reply in progress; its partial text is kept and marked stopped. `reason` is shown
   * on the message when the stop wasn't the user's own (e.g. the app went to the background).
   */
  stop(conversationId: string, reason?: string): void {
    const controller = this.active.get(conversationId);
    if (!controller) return;
    if (reason) this.stopReasons.set(conversationId, reason);
    controller.abort();
  }

  /** Conversations with a reply streaming right now. */
  activeConversations(): string[] {
    return [...this.active.keys()];
  }

  isBusy(conversationId: string): boolean {
    return this.queue.size(conversationId) > 0;
  }

  private emitQueued(conversationId: string) {
    this.deps.onEvent({ type: 'queued', conversationId, pending: [...(this.pending.get(conversationId) ?? [])] });
  }

  private epoch(conversationId: string): number {
    return this.epochs.get(conversationId) ?? 0;
  }

  /** The chat was cancelled or deleted while this turn waited (model loading, consent, queue). */
  private async gone(conversationId: string, epoch: number): Promise<boolean> {
    return this.epoch(conversationId) !== epoch || !(await this.deps.repo.getConversation(conversationId));
  }

  private async runNewTurn(conversationId: string, text: string, dequeue: () => void, epoch: number): Promise<void> {
    const { repo } = this.deps;
    if (this.epoch(conversationId) !== epoch) return;
    const conversation = await repo.getConversation(conversationId);
    if (!conversation) return;
    const stored = await repo.listMessages(conversationId);
    const history = buildHistory(stored);
    const resolved = await this.deps.resolveTarget({ conversation, text, history });
    if (await this.gone(conversationId, epoch)) return;
    if (!resolved.ok) {
      dequeue();
      this.deps.onEvent({ type: 'rejected', conversationId, text, message: resolved.message });
      return;
    }
    const target = resolved.target;
    const systemPrompt = conversation.systemPrompt ?? this.deps.defaultSystemPrompt();
    const messages = mergeUser(history, text);

    const fit = await this.fitLocal(target, systemPrompt, messages);
    const meta: AssistantMeta = {
      target: target.target,
      providerKind: target.providerKind,
      endpointId: target.endpointId,
      model: target.model,
      modelLabel: target.modelLabel,
      routeReason: target.routeReason,
      droppedCount: fit.kind === 'fit' ? fit.dropped : 0,
    };
    const eventText = fit.kind === 'fit' && fit.dropped > 0 ? describeDrop(fit.dropped, target.local!.contextTokens) : undefined;
    let rows: TurnRows;
    try {
      rows = await repo.beginTurn(conversationId, text, meta, eventText);
    } catch (err) {
      if (await this.gone(conversationId, epoch)) return;
      // Nothing was stored, so the text goes back to the composer instead of vanishing.
      dequeue();
      this.deps.onEvent({ type: 'rejected', conversationId, text, message: `Couldn’t save this message (${(err as Error)?.message ?? err}). Try again.` });
      return;
    }
    dequeue();
    this.deps.onEvent({ type: 'started', conversationId, rows, target });

    if (fit.kind === 'too-long') {
      await repo.finishAssistant(rows.assistant.id, { status: 'error', content: '', reasoning: null, error: fit.message });
      this.deps.onEvent({ type: 'finished', conversationId, messageId: rows.assistant.id, status: 'error' });
      return;
    }
    await this.stream(conversationId, rows.assistant.id, target, systemPrompt, fit.messages);
  }

  private async runRetry(conversationId: string, assistantMessageId: string, epoch: number): Promise<void> {
    const { repo } = this.deps;
    if (this.epoch(conversationId) !== epoch) return;
    const conversation = await repo.getConversation(conversationId);
    const stored = await repo.listMessages(conversationId);
    const target = stored.find((m) => m.id === assistantMessageId);
    if (!conversation || !target || target.role !== 'assistant' || target.status === 'complete') return;
    const before = stored.filter((m) => m.seq < target.seq);
    const lastUser = [...before].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    const history = buildHistory(before.filter((m) => m.seq < lastUser.seq));
    const resolved = await this.deps.resolveTarget({ conversation, text: lastUser.content, history });
    if (await this.gone(conversationId, epoch)) return;
    if (!resolved.ok) {
      this.deps.onEvent({ type: 'rejected', conversationId, text: '', message: resolved.message });
      return;
    }
    const t = resolved.target;
    const systemPrompt = conversation.systemPrompt ?? this.deps.defaultSystemPrompt();
    const fit = await this.fitLocal(t, systemPrompt, mergeUser(history, lastUser.content));
    const dropped = fit.kind === 'fit' ? fit.dropped : 0;
    await repo.resetForRetry(assistantMessageId, {
      target: t.target,
      providerKind: t.providerKind,
      endpointId: t.endpointId,
      model: t.model,
      modelLabel: t.modelLabel,
      routeReason: t.routeReason,
      droppedCount: dropped,
    });
    // Same visible notice as a new turn when the retry leaves history out (never silently), and
    // gone again when it fits.
    const event = await repo.setRetryNotice(assistantMessageId, dropped > 0 ? describeDrop(dropped, t.local!.contextTokens) : null);
    const rows = { user: lastUser, event, assistant: (await repo.getMessage(assistantMessageId))! };
    this.deps.onEvent({ type: 'started', conversationId, rows, target: t });
    if (fit.kind === 'too-long') {
      await repo.finishAssistant(assistantMessageId, { status: 'error', content: '', reasoning: null, error: fit.message });
      this.deps.onEvent({ type: 'finished', conversationId, messageId: assistantMessageId, status: 'error' });
      return;
    }
    await this.stream(conversationId, assistantMessageId, t, systemPrompt, fit.messages);
  }

  private async fitLocal(
    target: TurnTarget,
    systemPrompt: string,
    messages: NormalizedMessage[],
  ): Promise<{ kind: 'fit'; messages: NormalizedMessage[]; dropped: number } | { kind: 'too-long'; message: string }> {
    if (!target.local) return { kind: 'fit', messages, dropped: 0 };
    const { contextTokens, reserveForOutput, countTokens } = target.local;
    const [systemTokens, ...counts] = await Promise.all([countTokens(systemPrompt), ...messages.map((m) => countTokens(m.content))]);
    const fit = fitContext({
      systemTokens: systemTokens ?? 0,
      messages: messages.map((m, i) => ({ role: m.role, tokens: (counts[i] ?? 0) + 8 })),
      contextTokens,
      reserveForOutput,
    });
    if (!fit.ok) {
      return {
        kind: 'too-long',
        message: `This message is about ${fit.required.toLocaleString()} tokens with instructions and reply space, more than this on-device model’s ${fit.available.toLocaleString()}-token context. Shorten it, or pick a cloud model and retry.`,
      };
    }
    return { kind: 'fit', messages: messages.slice(fit.firstIncluded), dropped: fit.droppedCount };
  }

  private async stream(
    conversationId: string,
    messageId: string,
    target: TurnTarget,
    systemPrompt: string,
    messages: NormalizedMessage[],
  ): Promise<void> {
    const { repo } = this.deps;
    // On-device only: a LAN computer also has target 'local' but needs no GPU here.
    const blocked = target.providerKind === 'local' ? (this.deps.localUnavailable?.() ?? null) : null;
    if (blocked) {
      await repo.finishAssistant(messageId, { status: 'stopped', content: '', reasoning: null, finishReason: 'aborted', error: blocked, durationMs: 0 });
      this.deps.onEvent({ type: 'finished', conversationId, messageId, status: 'stopped' });
      return;
    }
    const controller = new AbortController();
    this.active.set(conversationId, controller);
    const started = this.now();
    const checkpointMs = this.deps.checkpointMs ?? 1000;
    const monitor = target.target === 'local' ? new ThroughputMonitor() : null;
    let text = '';
    let reasoning = '';
    let usage: TokenUsage | null = null;
    let finishReason: FinishReason | null = null;
    let expectedSeq = 0;
    let lastCheckpoint = started;
    // What the turn used, as reported or estimated. Stopped and failed replies were billed too.
    const spend = () => {
      const u: TokenUsage = usage ?? {
        inputTokens: estimateTokens(systemPrompt) + messages.reduce((n, m) => n + estimateTokens(m.content), 0),
        outputTokens: estimateTokens(text + reasoning),
      };
      return { usage: u, estimated: usage === null, cost: target.price ? computeCostUSD(u, target.price) : 0 };
    };
    const logUsage = (s: ReturnType<typeof spend>) =>
      repo.insertUsage({
        conversationId,
        messageId,
        target: target.target,
        providerKind: target.providerKind,
        providerLabel: target.providerLabel,
        endpointId: target.endpointId,
        model: target.model,
        inputTokens: s.usage.inputTokens,
        outputTokens: s.usage.outputTokens,
        cachedInputTokens: s.usage.cachedInputTokens ?? 0,
        costUSD: s.cost,
        priced: target.price !== null,
        estimated: s.estimated,
      });

    try {
      const gen = this.deps.generation();
      for await (const chunk of target.stream({
        model: target.model,
        systemPrompt: systemPrompt || undefined,
        messages,
        temperature: gen.temperature,
        maxOutputTokens: target.local ? Math.min(gen.maxOutputTokens ?? target.local.reserveForOutput, target.local.reserveForOutput) : gen.maxOutputTokens,
        signal: controller.signal,
      })) {
        if (chunk.seq !== expectedSeq) {
          throw new ProviderError({
            kind: 'protocol',
            message: `Stream chunk ${chunk.seq} arrived where ${expectedSeq} was expected.`,
            providerDisplayName: target.providerLabel,
          });
        }
        expectedSeq++;
        switch (chunk.type) {
          case 'text':
            text += chunk.text;
            break;
          case 'snapshot':
            text = chunk.text;
            break;
          case 'reasoning':
            reasoning += chunk.text;
            break;
          case 'usage':
            usage = chunk.usage;
            break;
          case 'done':
            finishReason = chunk.finishReason;
            break;
        }
        if (chunk.type === 'text' || chunk.type === 'snapshot' || chunk.type === 'reasoning') {
          this.deps.onEvent({ type: 'delta', conversationId, messageId, text, reasoning });
          if (monitor && chunk.type !== 'reasoning') {
            const t = monitor.record(this.now());
            this.deps.onEvent({ type: 'throughput', conversationId, ...t });
          }
          const now = this.now();
          if (now - lastCheckpoint >= checkpointMs) {
            lastCheckpoint = now;
            await repo.saveProgress(messageId, text, reasoning || null);
          }
        }
      }
      if (controller.signal.aborted) throw Object.assign(new Error('Stopped'), { name: 'AbortError' });

      const s = spend();
      await repo.finishAssistant(messageId, {
        status: 'complete',
        content: text,
        reasoning: reasoning || null,
        finishReason,
        inputTokens: s.usage.inputTokens,
        outputTokens: s.usage.outputTokens,
        costUSD: target.target === 'cloud' ? s.cost : 0,
        priced: target.price !== null,
        durationMs: this.now() - started,
      });
      await logUsage(s);
      this.deps.onEvent({ type: 'finished', conversationId, messageId, status: 'complete' });
    } catch (err) {
      const e = toProviderError(err, target.providerLabel);
      // A request cancelled before its headers fails with a plain fetch error, so the signal, not
      // the error's kind, says whether this was a stop.
      const stopped = controller.signal.aborted || e.kind === 'aborted';
      const stopReason = this.stopReasons.get(conversationId) ?? null;
      this.stopReasons.delete(conversationId);
      const s = usage !== null || text || reasoning ? spend() : null;
      await repo.finishAssistant(messageId, {
        status: stopped ? 'stopped' : 'error',
        content: text,
        reasoning: reasoning || null,
        finishReason: stopped ? 'aborted' : finishReason,
        error: stopped ? stopReason : e.userMessage,
        ...(s
          ? { inputTokens: s.usage.inputTokens, outputTokens: s.usage.outputTokens, costUSD: target.target === 'cloud' ? s.cost : 0, priced: target.price !== null }
          : {}),
        durationMs: this.now() - started,
      });
      if (s) await logUsage(s);
      this.deps.onEvent({ type: 'finished', conversationId, messageId, status: stopped ? 'stopped' : 'error' });
    } finally {
      if (this.active.get(conversationId) === controller) this.active.delete(conversationId);
    }
  }
}

function mergeUser(history: NormalizedMessage[], text: string): NormalizedMessage[] {
  const out = history.map((m) => ({ ...m }));
  const last = out[out.length - 1];
  if (last?.role === 'user') last.content = `${last.content}\n\n${text}`;
  else out.push({ role: 'user', content: text });
  return out;
}
