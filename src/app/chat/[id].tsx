import { router, Stack, useLocalSearchParams, type ErrorBoundaryProps } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';

import { Composer } from '@/components/chat/Composer';
import { MessageBubble } from '@/components/chat/MessageBubble';
import { ModelPicker } from '@/components/chat/ModelPicker';
import { Icon } from '@/components/Icon';
import type { Where } from '@/components/TargetBadge';
import { Banner, Button, EmptyState, T } from '@/components/ui';
import { useConversation } from '@/hooks/data';
import { getRunner } from '@/lib/chat/engine';
import type { ChatMessage, ComposerSelection } from '@/lib/chat/types';
import { NO_MODEL_REASONS } from '@/lib/routing/rules';
import { getRepo } from '@/lib/db/client';
import { isLanEndpoint } from '@/lib/providers/instances';
import { useEndpoints } from '@/stores/endpoints';
import { useRuntime } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';
import { space, useTheme } from '@/theme';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Own-property read: a deep-linked id such as `constructor` must not resolve an inherited member. */
const own = <T,>(record: Record<string, T | undefined>, key: string): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined);

/**
 * A chat that fails to render (replies are untrusted model output) shows this instead of taking
 * the app down, and keeps a way out: retry, or open the chat's settings, which can delete it
 * without rendering its messages.
 */
export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const id = typeof rawId === 'string' && UUID.test(rawId) ? rawId : '';
  return (
    <EmptyState
      icon="exclamationmark.triangle.fill"
      title="This chat couldn’t be shown"
      body="Something in it couldn’t be displayed. Try again, or delete the chat from its settings."
      action={
        <View style={{ gap: space.sm }}>
          <Button title="Try again" onPress={() => void retry()} />
          {id ? <Button title="Chat settings" kind="secondary" onPress={() => router.push(`/conversation/${id}`)} /> : null}
        </View>
      }
    />
  );
}

export default function ChatScreen() {
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  // Every conversation id is a uuid.v4; anything else (a crafted deep link) is simply not a chat.
  const id = typeof rawId === 'string' && UUID.test(rawId) ? rawId : '';
  const { c } = useTheme();
  const headerHeight = useHeaderHeight();
  const { conversation, messages, loaded, reload } = useConversation(id);
  const live = useRuntime((s) => own(s.streams, id));
  const pending = useRuntime((s) => own(s.pending, id));
  const rejected = useRuntime((s) => own(s.rejected, id));
  const online = useRuntime((s) => s.online);
  const endpoints = useEndpoints((s) => s.endpoints);
  const defaultSelection = useSettings((s) => s.defaultSelection);
  const [pickerOpen, setPickerOpen] = useState(false);

  const selection: ComposerSelection = conversation?.selection ?? defaultSelection;
  const endpoint = selection.mode === 'cloud' ? endpoints.find((e) => e.instanceId === selection.endpointId) : undefined;
  const where: Where | null =
    selection.mode === 'local' ? 'device' : selection.mode === 'cloud' ? (endpoint && isLanEndpoint(endpoint) ? 'lan' : 'cloud') : null;

  const reversed = useMemo(() => [...messages].reverse(), [messages]);

  const send = useCallback(
    (text: string) => {
      void getRunner().then((r) => r.send(id, text));
    },
    [id],
  );
  const retry = useCallback(
    (m: ChatMessage) => {
      void getRunner().then((r) => r.retry(id, m.id));
    },
    [id],
  );
  const stop = useCallback(() => {
    void getRunner().then((r) => r.stop(id));
  }, [id]);

  // A chat left with nothing sent isn't kept, or every New chat tap that's backed out of would
  // leave an empty "New chat" row. One with its own system prompt was set up on purpose.
  useEffect(
    () => () => {
      void (async () => {
        if ((await getRunner()).isBusy(id)) return;
        const repo = await getRepo();
        const conv = await repo.getConversation(id);
        if (!conv || conv.systemPrompt !== null || (await repo.listMessages(id)).length > 0) return;
        await repo.deleteConversation(id);
        useRuntime.getState().bump(id);
      })();
    },
    [id],
  );

  const changeSelection = async (s: ComposerSelection) => {
    await (await getRepo()).updateConversation(id, { selection: s });
    useSettings.getState().set({ defaultSelection: s });
    reload();
  };

  if (!id || (loaded && !conversation)) {
    return <EmptyState icon="exclamationmark.triangle.fill" title="Chat not found" body="It may have been deleted." />;
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: c.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={headerHeight}
    >
      <Stack.Screen
        options={{
          title: conversation?.title ?? '',
          headerRight: () => (
            <Pressable accessibilityRole="button" accessibilityLabel="Chat settings" hitSlop={12} onPress={() => router.push(`/conversation/${id}`)}>
              <Icon name="slider.horizontal.3" size={20} color={c.accent} />
            </Pressable>
          ),
        }}
      />
      {where === 'cloud' && !online ? (
        <Banner
          icon="wifi.slash"
          tone="warning"
          title="You’re offline"
          body="This chat is set to a cloud model. Switch to On-device or Auto to keep going."
          action={
            <Pressable accessibilityRole="button" onPress={() => setPickerOpen(true)} style={{ marginTop: space.sm }}>
              <T variant="callout" color="accent" style={{ fontWeight: '600' }}>
                Change model
              </T>
            </Pressable>
          }
        />
      ) : null}
      <FlatList
        inverted
        data={reversed}
        keyExtractor={(m) => m.id}
        renderItem={({ item }) => (
          <MessageBubble m={item} live={live?.messageId === item.id ? live : undefined} onRetry={live && !live.done ? undefined : retry} />
        )}
        contentContainerStyle={{ paddingVertical: space.md }}
        keyboardDismissMode="interactive"
        ListEmptyComponent={
          loaded ? (
            <View style={{ transform: [{ scaleY: -1 }], paddingTop: 120, alignItems: 'center', paddingHorizontal: space.xxl }}>
              <T variant="title" style={{ textAlign: 'center' }}>
                What’s on your mind?
              </T>
              <T color="textSecondary" style={{ textAlign: 'center', marginTop: space.sm }}>
                Every reply shows where it ran: on this device, your computer, or a cloud provider.
              </T>
            </View>
          ) : undefined
        }
      />
      {rejected ? (
        <Banner
          icon="hand.raised.fill"
          tone="info"
          title={rejected.message}
          action={
            Object.values(NO_MODEL_REASONS).includes(rejected.message as never) ? (
              <Pressable accessibilityRole="button" onPress={() => router.push('/models')} style={{ marginTop: space.sm }}>
                <T variant="callout" color="accent" style={{ fontWeight: '600' }}>
                  Open Models
                </T>
              </Pressable>
            ) : undefined
          }
        />
      ) : null}
      <Composer
        selection={selection}
        where={where}
        busy={!!live && !live.done}
        queued={pending ?? []}
        restore={rejected ?? null}
        onOpenPicker={() => setPickerOpen(true)}
        onSend={send}
        onStop={stop}
      />
      <ModelPicker visible={pickerOpen} value={selection} onChange={(s) => void changeSelection(s)} onClose={() => setPickerOpen(false)} />
    </KeyboardAvoidingView>
  );
}
