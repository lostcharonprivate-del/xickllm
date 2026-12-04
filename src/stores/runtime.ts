import { create } from 'zustand';

import type { EndpointConfig } from '@/lib/providers/types';

/** In-memory state for work in progress. Nothing here is persisted. */

export interface LiveStream {
  messageId: string;
  text: string;
  reasoning: string;
  target: 'local' | 'cloud';
  /** Running in the on-device engine (as opposed to cloud or a LAN endpoint). */
  onDevice: boolean;
  modelLabel: string;
  providerLabel: string;
  startedAt: number;
  tokensPerSecond?: number;
  throttled?: boolean;
  /** Finished; kept briefly so the final text shows until the stored message reloads. */
  done?: boolean;
}

interface RuntimeState {
  streams: Record<string, LiveStream | undefined>;
  /** Messages waiting for the current reply to finish, per conversation. */
  pending: Record<string, string[] | undefined>;
  /** Last message that couldn't be sent (declined consent, nothing available), to restore to the composer. */
  rejected: Record<string, { text: string; message: string; at: number } | undefined>;
  /** Bumped whenever a conversation's stored messages change, so screens reload. */
  revision: Record<string, number | undefined>;
  listRevision: number;
  online: boolean;
  connected: boolean;
  onWifi: boolean;
  thermal: 'nominal' | 'fair' | 'serious' | 'critical' | 'unknown';
  set: (patch: Partial<Omit<RuntimeState, 'set' | 'patchStream' | 'bump'>>) => void;
  patchStream: (conversationId: string, patch: Partial<LiveStream> | null) => void;
  bump: (conversationId: string) => void;
}

export const useRuntime = create<RuntimeState>()((set) => ({
  streams: {},
  pending: {},
  rejected: {},
  revision: {},
  listRevision: 0,
  online: true,
  connected: true,
  onWifi: true,
  thermal: 'nominal',
  set: (patch) => set(patch),
  patchStream: (id, patch) =>
    set((s) => {
      const streams = { ...s.streams };
      if (patch === null) delete streams[id];
      else streams[id] = { ...(streams[id] as LiveStream), ...patch };
      return { streams };
    }),
  bump: (id) => set((s) => ({ revision: { ...s.revision, [id]: (s.revision[id] ?? 0) + 1 }, listRevision: s.listRevision + 1 })),
}));

/**
 * Promise-based prompts that the engine awaits (consent, cloud confirmation) and a host
 * component at the root renders.
 */
export type Prompt =
  | { kind: 'consent'; endpoint: EndpointConfig; resolve: (ok: boolean) => void }
  | { kind: 'confirm-cloud'; providerLabel: string; modelLabel: string; reason: string; resolve: (ok: boolean) => void };

interface PromptState {
  queue: Prompt[];
  push: (p: Prompt) => void;
  resolveFirst: (ok: boolean) => void;
}

export const usePrompts = create<PromptState>()((set, get) => ({
  queue: [],
  push: (p) => set((s) => ({ queue: [...s.queue, p] })),
  resolveFirst: (ok) => {
    const [first, ...rest] = get().queue;
    set({ queue: rest });
    first?.resolve(ok);
  },
}));

export function requestConsent(endpoint: EndpointConfig): Promise<boolean> {
  return new Promise((resolve) => usePrompts.getState().push({ kind: 'consent', endpoint, resolve }));
}

export function requestCloudConfirm(providerLabel: string, modelLabel: string, reason: string): Promise<boolean> {
  return new Promise((resolve) => usePrompts.getState().push({ kind: 'confirm-cloud', providerLabel, modelLabel, reason, resolve }));
}
