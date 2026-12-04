import { useEffect, useState } from 'react';

import type { ChatMessage, Conversation, ConversationSummary } from '@/lib/chat/types';
import { getRepo } from '@/lib/db/client';
import { useEntitlements } from '@/stores/entitlements';
import { useRuntime } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';

export function useIsPro(): boolean {
  const isPro = useEntitlements((s) => s.isPro);
  const simulated = useSettings((s) => s.devSimulatePro);
  return isPro || (__DEV__ && simulated);
}

export function useConversations(search: string): ConversationSummary[] | null {
  const rev = useRuntime((s) => s.listRevision);
  const [data, setData] = useState<ConversationSummary[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    void getRepo()
      .then((r) => r.listConversations(search))
      .then(
        (rows) => !cancelled && setData(rows),
        // A failed load must not leave the list on its loading state forever: keep what is
        // showing, or show an empty list rather than nothing.
        () => !cancelled && setData((prev) => prev ?? []),
      );
    return () => {
      cancelled = true;
    };
  }, [search, rev]);
  return data;
}

export function useConversation(id: string): { conversation: Conversation | null; messages: ChatMessage[]; loaded: boolean; reload: () => void } {
  const rev = useRuntime((s) => (Object.hasOwn(s.revision, id) ? s.revision[id] : undefined) ?? 0);
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{ conversation: Conversation | null; messages: ChatMessage[]; loaded: boolean }>({
    conversation: null,
    messages: [],
    loaded: false,
  });
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const repo = await getRepo();
      const [conversation, messages] = await Promise.all([repo.getConversation(id), repo.listMessages(id)]);
      if (!cancelled) setState({ conversation, messages, loaded: true });
    })();
    return () => {
      cancelled = true;
    };
  }, [id, rev, nonce]);
  return { ...state, reload: () => setNonce((n) => n + 1) };
}
