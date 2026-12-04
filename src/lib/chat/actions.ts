import { router } from 'expo-router';

import { getRepo } from '@/lib/db/client';
import { useRuntime } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';

export async function newChat(): Promise<void> {
  const repo = await getRepo();
  const conv = await repo.createConversation({ selection: useSettings.getState().defaultSelection });
  useRuntime.getState().bump(conv.id);
  router.push(`/chat/${conv.id}`);
}
