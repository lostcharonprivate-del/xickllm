import type { ChatMessage, ComposerSelection, Conversation, ConversationSummary, MessageStatus } from '@/lib/chat/types';
import { markdownPreview } from '@/lib/chat/markdown';
import { DEFAULT_TITLE } from '@/lib/chat/types';
import { Mutex } from '@/lib/chat/turnQueue';
import type { FinishReason, ProviderKind } from '@/lib/providers/types';
import type { UsageRow } from '@/lib/usage/aggregate';

import { ReadGate, realLater, type Later } from './readGate';
import type { SqlDb, SqlValue } from './types';

/** A checkpoint that couldn't finish is retried after these delays; every launch runs one too. */
export const CHECKPOINT_RETRY_MS: readonly number[] = [250, 2_000, 10_000];
/** How long a checkpoint waits for reads in flight before leaving the work to a retry. */
export const CHECKPOINT_DRAIN_TIMEOUT_MS = 2_000;

interface MessageRow {
  id: string;
  conversation_id: string;
  seq: number;
  role: ChatMessage['role'];
  content: string;
  reasoning: string | null;
  status: MessageStatus;
  target: ChatMessage['target'];
  provider_kind: string | null;
  endpoint_id: string | null;
  model: string | null;
  model_label: string | null;
  route_reason: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: number | null;
  priced: number;
  finish_reason: string | null;
  error: string | null;
  dropped_count: number;
  duration_ms: number | null;
  created_at: number;
}

interface ConversationRow {
  id: string;
  title: string;
  system_prompt: string | null;
  selection: string | null;
  created_at: number;
  updated_at: number;
}

const toMessage = (r: MessageRow): ChatMessage => ({
  id: r.id,
  conversationId: r.conversation_id,
  seq: r.seq,
  role: r.role,
  content: r.content,
  reasoning: r.reasoning,
  status: r.status,
  target: r.target,
  providerKind: r.provider_kind as ChatMessage['providerKind'],
  endpointId: r.endpoint_id,
  model: r.model,
  modelLabel: r.model_label,
  routeReason: r.route_reason,
  inputTokens: r.input_tokens,
  outputTokens: r.output_tokens,
  costUSD: r.cost_usd,
  priced: r.priced === 1,
  finishReason: r.finish_reason as FinishReason | null,
  error: r.error,
  droppedCount: r.dropped_count,
  durationMs: r.duration_ms,
  createdAt: r.created_at,
});

/**
 * A reply's preview for the Chats list. Replies are untrusted model output, and one that can't be
 * previewed must not take the whole list down with it: fall back to its plain start.
 */
export function safePreview(reply: string, maxLength = 240): string {
  try {
    return markdownPreview(reply, maxLength);
  } catch {
    const flat = reply.slice(0, maxLength * 4).replace(/\s+/g, ' ').trim();
    return flat.length > maxLength ? `${flat.slice(0, maxLength - 1).trimEnd()}…` : flat;
  }
}

function parseSelection(json: string | null): ComposerSelection | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as ComposerSelection;
  } catch {
    return null;
  }
}

const toConversation = (r: ConversationRow): Conversation => ({
  id: r.id,
  title: r.title,
  systemPrompt: r.system_prompt,
  selection: parseSelection(r.selection),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export interface AssistantMeta {
  target: 'local' | 'cloud';
  providerKind: ProviderKind | 'local';
  endpointId: string | null;
  model: string;
  modelLabel: string;
  routeReason: string;
  droppedCount?: number;
}

export interface TurnRows {
  user: ChatMessage;
  event: ChatMessage | null;
  assistant: ChatMessage;
}

export interface RepoDeps {
  newId: () => string;
  now: () => number;
  /** Schedules checkpoint retries. Defaults to setTimeout; tests pass a manual clock. */
  later?: Later;
}

export function titleFrom(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  if (!oneLine) return DEFAULT_TITLE;
  return oneLine.length > 48 ? `${oneLine.slice(0, 47).trimEnd()}…` : oneLine;
}

export function createRepo(db: SqlDb, deps: RepoDeps) {
  const { newId, now, later = realLater } = deps;
  // expo-sqlite's withTransactionAsync is a plain BEGIN/COMMIT on the one shared connection: a
  // second BEGIN from another conversation's turn fails, and its ROLLBACK (or any other write that
  // lands in between) would take the first turn's rows with it. Every write waits its turn here.
  const writeLock = new Mutex();
  const write = (source: string, params: SqlValue[]) => writeLock.run(() => db.runAsync(source, params));
  const transaction = (task: () => Promise<void>) => writeLock.run(() => db.withTransactionAsync(task));
  // A checkpoint or VACUUM fails while any read on the connection is part-way through (see
  // ReadGate), so reads go through the gate and that maintenance waits for them. Reads inside a
  // transaction already hold the write lock, which maintenance also takes, so they can't overlap it.
  const gate = new ReadGate(later);
  function all<T>(source: string, params: SqlValue[]): Promise<T[]> {
    return gate.read(() => db.getAllAsync<T>(source, params));
  }
  function first<T>(source: string, params: SqlValue[]): Promise<T | null> {
    return gate.read(() => db.getFirstAsync<T>(source, params));
  }

  async function getMessage(id: string): Promise<ChatMessage | null> {
    const row = await first<MessageRow>('SELECT * FROM messages WHERE id = ?', [id]);
    return row ? toMessage(row) : null;
  }

  type Upkeep = 'checkpoint' | 'vacuum';
  // Work a failed run left undone, the one pending retry (its cancel function), and how many
  // retries have been used since a delete or the launch last asked for upkeep.
  let owed: Upkeep | null = null;
  let retry: (() => void) | null = null;
  let retries = 0;

  /**
   * Folds the write-ahead log into app.db and empties it, so a deleted chat's earlier page images
   * don't stay readable in app.db-wal; `vacuum` also drops the freed pages from app.db. It never
   * throws, because the rows are already gone. Work that can't finish now stays owed (an owed
   * VACUUM rides along with the next checkpoint). A single retry timer runs whatever is owed when
   * it fires (`kind` null), a new request gets a fresh set of retries, and every launch asks again.
   * Returns whether nothing is left owed.
   */
  function upkeep(kind: Upkeep | null): Promise<boolean> {
    return writeLock.run(async () => {
      if (kind) retries = 0;
      const job: Upkeep | null = kind === 'vacuum' || owed === 'vacuum' ? 'vacuum' : (kind ?? owed);
      if (!job) return true; // a retry whose work a newer run already did
      let done = false;
      let vacuumed = false;
      try {
        const r = await gate.exclusive(async () => {
          // VACUUM writes the rebuilt file through the WAL, so the checkpoint below comes after it.
          if (job === 'vacuum') {
            await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE); VACUUM;');
            vacuumed = true;
          }
          // busy = 1: another connection still reads an older snapshot, so the WAL wasn't emptied.
          const res = await db.getFirstAsync<{ busy: number }>('PRAGMA wal_checkpoint(TRUNCATE)', []);
          return res?.busy === 0;
        }, CHECKPOINT_DRAIN_TIMEOUT_MS);
        done = r.ran && r.value;
      } catch {
        // e.g. SQLITE_LOCKED from a statement the gate doesn't know about. Retried below.
      }
      if (done) {
        owed = null;
        retry?.();
        retry = null;
        return true;
      }
      owed = job === 'vacuum' && !vacuumed ? 'vacuum' : 'checkpoint';
      // A retry that's already pending carries on; a stale run must not cancel or end it.
      const delay = CHECKPOINT_RETRY_MS[retries];
      if (!retry && delay !== undefined) {
        retries++;
        retry = later(() => {
          retry = null;
          void upkeep(null);
        }, delay);
      }
      return false;
    });
  }

  return {
    async createConversation(opts: { systemPrompt?: string | null; selection?: ComposerSelection | null } = {}): Promise<Conversation> {
      const ts = now();
      const conv: Conversation = {
        id: newId(),
        title: DEFAULT_TITLE,
        systemPrompt: opts.systemPrompt ?? null,
        selection: opts.selection ?? null,
        createdAt: ts,
        updatedAt: ts,
      };
      await write(
        'INSERT INTO conversations (id, title, system_prompt, selection, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [conv.id, conv.title, conv.systemPrompt, conv.selection ? JSON.stringify(conv.selection) : null, ts, ts],
      );
      return conv;
    },

    async getConversation(id: string): Promise<Conversation | null> {
      const row = await first<ConversationRow>('SELECT * FROM conversations WHERE id = ?', [id]);
      return row ? toConversation(row) : null;
    },

    async updateConversation(
      id: string,
      patch: Partial<Pick<Conversation, 'title' | 'systemPrompt' | 'selection'>>,
    ): Promise<void> {
      const sets: string[] = [];
      const params: SqlValue[] = [];
      if (patch.title !== undefined) {
        sets.push('title = ?');
        params.push(patch.title);
      }
      if (patch.systemPrompt !== undefined) {
        sets.push('system_prompt = ?');
        params.push(patch.systemPrompt);
      }
      if (patch.selection !== undefined) {
        sets.push('selection = ?');
        params.push(patch.selection ? JSON.stringify(patch.selection) : null);
      }
      if (sets.length === 0) return;
      await write(`UPDATE conversations SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    },

    /** Rejects only if the chat wasn't deleted; the checkpoint after it is best-effort (see upkeep). */
    async deleteConversation(id: string): Promise<void> {
      await write('DELETE FROM conversations WHERE id = ?', [id]);
      // The WAL keeps the deleted pages' old images until it is checkpointed and truncated.
      await upkeep('checkpoint');
    },

    /**
     * Run at launch, before anything else reads: finishes a checkpoint that a delete couldn't
     * complete before the app last closed, so the deleted chat's pages leave app.db-wal.
     */
    checkpoint: (): Promise<boolean> => upkeep('checkpoint'),

    async listConversations(search = ''): Promise<ConversationSummary[]> {
      const q = search.trim();
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const rows = await all<
        ConversationRow & {
          preview: string | null;
          preview_role: string | null;
          models: string | null;
          used_local: number;
          used_lan: number;
          used_cloud: number;
          message_count: number;
        }
      >(
        `SELECT c.*,
           (SELECT content FROM messages m WHERE m.conversation_id = c.id AND m.role != 'event' AND m.content != '' ORDER BY seq DESC LIMIT 1) AS preview,
           (SELECT role FROM messages m WHERE m.conversation_id = c.id AND m.role != 'event' AND m.content != '' ORDER BY seq DESC LIMIT 1) AS preview_role,
           (SELECT GROUP_CONCAT(model_label, '\u001f') FROM (
              SELECT model_label, MAX(seq) AS s FROM messages m
              WHERE m.conversation_id = c.id AND m.role = 'assistant' AND model_label IS NOT NULL
              GROUP BY model_label ORDER BY s DESC)) AS models,
           EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.target = 'local' AND m.provider_kind = 'local') AS used_local,
           EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.target = 'local' AND m.provider_kind = 'custom') AS used_lan,
           EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.target = 'cloud') AS used_cloud,
           (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.role != 'event') AS message_count
         FROM conversations c
         ${q ? `WHERE c.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ? ESCAPE '\\')` : ''}
         ORDER BY c.updated_at DESC`,
        q ? [like, like] : [],
      );
      return rows.map((r) => ({
        ...toConversation(r),
        // A reply's Markdown reads as plain text in the list; the user's own words stay as typed.
        preview: r.preview && r.preview_role === 'assistant' ? safePreview(r.preview) : r.preview,
        models: r.models ? r.models.split('\u001f') : [],
        usedLocal: r.used_local === 1,
        usedLan: r.used_lan === 1,
        usedCloud: r.used_cloud === 1,
        messageCount: r.message_count,
      }));
    },

    async listMessages(conversationId: string): Promise<ChatMessage[]> {
      const rows = await all<MessageRow>('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq ASC', [
        conversationId,
      ]);
      return rows.map(toMessage);
    },

    getMessage,

    /**
     * Atomically appends the user message, an optional context notice, and an assistant
     * placeholder with consecutive seq numbers. Called only from the conversation's TurnQueue,
     * so a turn's rows are always contiguous.
     */
    async beginTurn(conversationId: string, userText: string, assistant: AssistantMeta, eventText?: string): Promise<TurnRows> {
      let result: TurnRows | null = null;
      await transaction(async () => {
        const maxRow = await db.getFirstAsync<{ max_seq: number | null }>('SELECT MAX(seq) AS max_seq FROM messages WHERE conversation_id = ?', [
          conversationId,
        ]);
        let seq = (maxRow?.max_seq ?? 0) + 1;
        const ts = now();
        const insert = async (m: ChatMessage) => {
          await db.runAsync(
            `INSERT INTO messages (id, conversation_id, seq, role, content, reasoning, status, target, provider_kind, endpoint_id,
               model, model_label, route_reason, priced, dropped_count, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              m.id, m.conversationId, m.seq, m.role, m.content, m.reasoning, m.status, m.target, m.providerKind, m.endpointId,
              m.model, m.modelLabel, m.routeReason, m.priced ? 1 : 0, m.droppedCount, m.createdAt,
            ],
          );
          return m;
        };
        const base = (role: ChatMessage['role'], content: string, status: MessageStatus): ChatMessage => ({
          id: newId(),
          conversationId,
          seq: seq++,
          role,
          content,
          reasoning: null,
          status,
          target: null,
          providerKind: null,
          endpointId: null,
          model: null,
          modelLabel: null,
          routeReason: null,
          inputTokens: null,
          outputTokens: null,
          costUSD: null,
          priced: true,
          finishReason: null,
          error: null,
          droppedCount: 0,
          durationMs: null,
          createdAt: ts,
        });
        const user = await insert(base('user', userText, 'complete'));
        const event = eventText ? await insert(base('event', eventText, 'complete')) : null;
        const a = await insert({
          ...base('assistant', '', 'streaming'),
          target: assistant.target,
          providerKind: assistant.providerKind,
          endpointId: assistant.endpointId,
          model: assistant.model,
          modelLabel: assistant.modelLabel,
          routeReason: assistant.routeReason,
          droppedCount: assistant.droppedCount ?? 0,
        });
        const conv = await db.getFirstAsync<{ title: string }>('SELECT title FROM conversations WHERE id = ?', [conversationId]);
        if (conv?.title === DEFAULT_TITLE) {
          await db.runAsync('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?', [titleFrom(userText), ts, conversationId]);
        } else {
          await db.runAsync('UPDATE conversations SET updated_at = ? WHERE id = ?', [ts, conversationId]);
        }
        result = { user, event, assistant: a };
      });
      return result!;
    },

    /** Periodic checkpoint while streaming, so a crash keeps what was already generated. */
    async saveProgress(messageId: string, content: string, reasoning: string | null): Promise<void> {
      await write("UPDATE messages SET content = ?, reasoning = ? WHERE id = ? AND status = 'streaming'", [content, reasoning, messageId]);
    },

    async finishAssistant(
      messageId: string,
      f: {
        status: Exclude<MessageStatus, 'streaming'>;
        content: string;
        reasoning: string | null;
        finishReason?: FinishReason | null;
        error?: string | null;
        inputTokens?: number | null;
        outputTokens?: number | null;
        costUSD?: number | null;
        priced?: boolean;
        durationMs?: number | null;
      },
    ): Promise<void> {
      await write(
        `UPDATE messages SET status = ?, content = ?, reasoning = ?, finish_reason = ?, error = ?, input_tokens = ?,
           output_tokens = ?, cost_usd = ?, priced = ?, duration_ms = ? WHERE id = ?`,
        [
          f.status, f.content, f.reasoning, f.finishReason ?? null, f.error ?? null, f.inputTokens ?? null, f.outputTokens ?? null,
          f.costUSD ?? null, f.priced === false ? 0 : 1, f.durationMs ?? null, messageId,
        ],
      );
    },

    /** Re-runs a failed/stopped reply in place, keeping its position in the conversation. */
    async resetForRetry(messageId: string, meta: AssistantMeta): Promise<void> {
      await write(
        `UPDATE messages SET status = 'streaming', content = '', reasoning = NULL, error = NULL, finish_reason = NULL,
           input_tokens = NULL, output_tokens = NULL, cost_usd = NULL, target = ?, provider_kind = ?, endpoint_id = ?,
           model = ?, model_label = ?, route_reason = ?, dropped_count = ? WHERE id = ? AND role = 'assistant'`,
        [meta.target, meta.providerKind, meta.endpointId, meta.model, meta.modelLabel, meta.routeReason, meta.droppedCount ?? 0, messageId],
      );
    },

    /**
     * The context notice directly before a retried reply: written, updated, or removed when the
     * retry fits again. Later rows shift so seq stays contiguous. Returns the notice, if any.
     */
    async setRetryNotice(assistantId: string, text: string | null): Promise<ChatMessage | null> {
      let notice: ChatMessage | null = null;
      await transaction(async () => {
        const a = await db.getFirstAsync<MessageRow>('SELECT * FROM messages WHERE id = ?', [assistantId]);
        if (!a) return;
        const prev = await db.getFirstAsync<MessageRow>('SELECT * FROM messages WHERE conversation_id = ? AND seq = ?', [a.conversation_id, a.seq - 1]);
        const existing = prev?.role === 'event' ? prev : null;
        // UNIQUE(conversation_id, seq) is checked row by row, so shifted rows pass through negative seqs.
        const shift = async (fromSeq: number, by: number) => {
          await db.runAsync('UPDATE messages SET seq = -(seq + ?) WHERE conversation_id = ? AND seq >= ?', [by, a.conversation_id, fromSeq]);
          await db.runAsync('UPDATE messages SET seq = -seq WHERE conversation_id = ? AND seq < 0', [a.conversation_id]);
        };
        if (text && existing) {
          await db.runAsync('UPDATE messages SET content = ? WHERE id = ?', [text, existing.id]);
          notice = toMessage({ ...existing, content: text });
        } else if (text) {
          await shift(a.seq, 1);
          const id = newId();
          await db.runAsync(
            `INSERT INTO messages (id, conversation_id, seq, role, content, status, priced, dropped_count, created_at)
             VALUES (?, ?, ?, 'event', ?, 'complete', 1, 0, ?)`,
            [id, a.conversation_id, a.seq, text, now()],
          );
          notice = await getMessage(id);
        } else if (existing) {
          await db.runAsync('DELETE FROM messages WHERE id = ?', [existing.id]);
          await shift(existing.seq + 1, -1);
        }
      });
      return notice;
    },

    /**
     * Run once at launch: any reply still marked streaming was cut off by the app being killed.
     * Mark it so the user sees what happened and can retry, instead of a forever-spinner.
     */
    async recoverInterrupted(): Promise<number> {
      const res = await write(
        "UPDATE messages SET status = 'interrupted', error = 'The app closed before this reply finished.' WHERE status = 'streaming'",
        [],
      );
      return res.changes;
    },

    async insertUsage(u: {
      conversationId: string | null;
      messageId: string | null;
      target: 'local' | 'cloud';
      providerKind: string;
      providerLabel: string;
      endpointId: string | null;
      model: string;
      inputTokens: number;
      outputTokens: number;
      cachedInputTokens: number;
      costUSD: number;
      priced: boolean;
      estimated: boolean;
    }): Promise<void> {
      await write(
        `INSERT INTO usage_events (id, created_at, conversation_id, message_id, target, provider_kind, provider_label, endpoint_id,
           model, input_tokens, output_tokens, cached_input_tokens, cost_usd, priced, estimated)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(), now(), u.conversationId, u.messageId, u.target, u.providerKind, u.providerLabel, u.endpointId, u.model,
          u.inputTokens, u.outputTokens, u.cachedInputTokens, u.costUSD, u.priced ? 1 : 0, u.estimated ? 1 : 0,
        ],
      );
    },

    async listUsage(since: number): Promise<UsageRow[]> {
      const rows = await all<{
        created_at: number;
        target: 'local' | 'cloud';
        provider_label: string;
        model: string;
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
        priced: number;
      }>('SELECT created_at, target, provider_label, model, input_tokens, output_tokens, cost_usd, priced FROM usage_events WHERE created_at >= ? ORDER BY created_at', [
        since,
      ]);
      return rows.map((r) => ({
        createdAt: r.created_at,
        target: r.target,
        providerLabel: r.provider_label,
        model: r.model,
        inputTokens: r.input_tokens,
        outputTokens: r.output_tokens,
        costUSD: r.cost_usd,
        priced: r.priced === 1,
      }));
    },

    /** Re-prices usage rows for a model once the user sets its price. */
    async repriceUsage(providerLabel: string, model: string, price: { input: number; output: number }): Promise<void> {
      await write(
        `UPDATE usage_events SET cost_usd = (input_tokens * ? + output_tokens * ?) / 1000000.0, priced = 1
         WHERE provider_label = ? AND model = ? AND priced = 0`,
        [price.input, price.output, providerLabel, model],
      );
    },

    async exportAll() {
      const conversations = await all<ConversationRow>('SELECT * FROM conversations ORDER BY created_at', []);
      const out = [];
      for (const c of conversations) {
        const messages = await all<MessageRow>('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq', [c.id]);
        out.push({ ...toConversation(c), messages: messages.map(toMessage) });
      }
      return { exportedAt: new Date(now()).toISOString(), conversations: out };
    },

    /** Rejects only if the rows weren't deleted; the VACUUM and checkpoint after it are best-effort. */
    async deleteAll(): Promise<void> {
      await transaction(async () => {
        await db.execAsync('DELETE FROM messages; DELETE FROM conversations; DELETE FROM usage_events;');
      });
      await upkeep('vacuum');
    },
  };
}

export type Repo = ReturnType<typeof createRepo>;
