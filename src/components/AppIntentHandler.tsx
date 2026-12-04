import * as AppIntents from 'expo-app-intents';
import { router } from 'expo-router';

import { newChat } from '@/lib/chat/actions';
import { getRunner } from '@/lib/chat/engine';
import { estimateTokens } from '@/lib/chat/tokens';
import { getRepo } from '@/lib/db/client';
import { HandledIds, parseInvocation } from '@/lib/intents/actions';
import { storage } from '@/lib/storage/mmkv';
import { useRuntime } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';

const HANDLED_KEY = 'app-intents.handled';

function loadHandled(): HandledIds {
  try {
    return new HandledIds(JSON.parse(storage.getString(HANDLED_KEY) ?? '[]') as string[]);
  } catch {
    return new HandledIds();
  }
}

const handled = loadHandled();

async function run(invocation: AppIntents.AppIntentInvocation): Promise<void> {
  if (handled.has(invocation.id)) return;
  const action = parseInvocation(invocation);
  const repo = await getRepo();

  switch (action.kind) {
    case 'ask': {
      // Same path as typing in the composer: routing rules, consent sheet, cost logging.
      const conv = await repo.createConversation({ selection: useSettings.getState().defaultSelection });
      useRuntime.getState().bump(conv.id);
      router.push(`/chat/${conv.id}`);
      void getRunner().then((r) => r.send(conv.id, action.question));
      break;
    }
    case 'recordAnswer': {
      const conv = await repo.createConversation();
      const rows = await repo.beginTurn(conv.id, action.question, {
        target: 'local',
        providerKind: 'local',
        endpointId: null,
        model: 'apple-foundation-model',
        modelLabel: action.model,
        routeReason: 'Answered through Siri or Shortcuts, on this device',
      });
      const inputTokens = estimateTokens(action.question);
      const outputTokens = estimateTokens(action.answer);
      await repo.finishAssistant(rows.assistant.id, {
        status: 'complete',
        content: action.answer,
        reasoning: null,
        finishReason: 'stop',
        inputTokens,
        outputTokens,
        costUSD: 0,
      });
      await repo.insertUsage({
        conversationId: conv.id,
        messageId: rows.assistant.id,
        target: 'local',
        providerKind: 'local',
        providerLabel: 'On device',
        endpointId: null,
        model: action.model,
        inputTokens,
        outputTokens,
        cachedInputTokens: 0,
        costUSD: 0,
        priced: true,
        estimated: true,
      });
      useRuntime.getState().bump(conv.id);
      break;
    }
    case 'newChat':
      await newChat();
      break;
    case 'invalid':
      break;
  }
  storage.set(HANDLED_KEY, JSON.stringify(handled.add(invocation.id)));
}

/**
 * Picks up Siri / Shortcuts invocations: the ones queued while the app wasn't running, then each
 * new one while it is. Rendered once, inside the navigator, after bootstrap.
 */
export function AppIntentHandler() {
  AppIntents.useAppIntents(async (pending, newIntent) => {
    const batch = newIntent ? [newIntent] : pending;
    for (const invocation of batch) {
      try {
        await run(invocation);
      } catch {
        // Leave it queued; it will be retried on the next launch.
        continue;
      }
      await AppIntents.removePendingInvocationAsync(invocation.id).catch(() => undefined);
    }
  });
  return null;
}
