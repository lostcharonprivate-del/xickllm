import type { FinishReason, ProviderKind } from '@/lib/providers/types';

/** What the composer's model picker is set to. */
export type ComposerSelection =
  | { mode: 'auto' }
  | { mode: 'local'; modelId: string }
  | { mode: 'cloud'; endpointId: string; model: string };

export type MessageRole = 'user' | 'assistant' | 'event';
export type MessageStatus = 'complete' | 'streaming' | 'error' | 'stopped' | 'interrupted';

export interface ChatMessage {
  id: string;
  conversationId: string;
  /** Position in the conversation. Unique per conversation; the only ordering ever used. */
  seq: number;
  role: MessageRole;
  content: string;
  reasoning: string | null;
  status: MessageStatus;
  target: 'local' | 'cloud' | null;
  providerKind: ProviderKind | 'local' | null;
  endpointId: string | null;
  model: string | null;
  modelLabel: string | null;
  routeReason: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costUSD: number | null;
  /** False when the tokens were counted but no price was known. */
  priced: boolean;
  finishReason: FinishReason | null;
  error: string | null;
  /** History messages left out of this turn's context (local models only). */
  droppedCount: number;
  durationMs: number | null;
  createdAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  /** Per-conversation system prompt; persisted, so it survives restarts. Null → app default. */
  systemPrompt: string | null;
  selection: ComposerSelection | null;
  createdAt: number;
  updatedAt: number;
}

export interface ConversationSummary extends Conversation {
  preview: string | null;
  /** Distinct labels of the models that answered, most recent first. */
  models: string[];
  /** Answered on this device (not the user's computer on the LAN, which is `usedLan`). */
  usedLocal: boolean;
  usedLan: boolean;
  usedCloud: boolean;
  messageCount: number;
}

export const DEFAULT_TITLE = 'New chat';
