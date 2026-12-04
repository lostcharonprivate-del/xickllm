import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActionSheetIOS, Alert, AppState, FlatList, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { TargetBadge } from '@/components/TargetBadge';
import { Banner, Button, EmptyState, T } from '@/components/ui';
import { useConversations } from '@/hooks/data';
import { newChat } from '@/lib/chat/actions';
import { stopConversation } from '@/lib/chat/engine';
import { getRepo } from '@/lib/db/client';
import { relativeTime } from '@/lib/format';
import type { ConversationSummary } from '@/lib/chat/types';
import { useRuntime } from '@/stores/runtime';
import { space, useTheme } from '@/theme';

export default function ChatsScreen() {
  const { c } = useTheme();
  const [search, setSearch] = useState('');
  const conversations = useConversations(search);
  const online = useRuntime((s) => s.online);
  const streams = useRuntime((s) => s.streams);
  const now = useNow();

  const remove = (item: ConversationSummary) => {
    const doDelete = async () => {
      try {
        await stopConversation(item.id); // a reply in progress stops spending and frees the engine
        await (await getRepo()).deleteConversation(item.id);
      } catch (e) {
        Alert.alert('Couldn’t delete this chat', (e as Error)?.message ?? String(e));
      } finally {
        useRuntime.getState().bump(item.id); // the list shows what's stored, either way
      }
    };
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { title: item.title, options: ['Delete chat', 'Cancel'], destructiveButtonIndex: 0, cancelButtonIndex: 1 },
        (i) => i === 0 && void doDelete(),
      );
    } else {
      Alert.alert('Delete chat?', item.title, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void doDelete() },
      ]);
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Chats',
          headerSearchBarOptions: {
            placeholder: 'Search chats',
            onChangeText: (e) => setSearch(e.nativeEvent.text),
            onCancelButtonPress: () => setSearch(''),
          },
          headerRight: () => (
            <Pressable accessibilityRole="button" accessibilityLabel="New chat" hitSlop={12} onPress={() => void newChat()}>
              <Icon name="square.and.pencil" size={22} color={c.accent} />
            </Pressable>
          ),
        }}
      />
      <FlatList
        style={{ flex: 1, backgroundColor: c.bg }}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        data={conversations ?? []}
        extraData={now}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={
          !online ? (
            <Banner
              icon="wifi.slash"
              tone="info"
              title="You’re offline"
              body="On-device models still work. Cloud providers will be available again when you reconnect."
            />
          ) : undefined
        }
        ListEmptyComponent={
          conversations === null ? undefined : search ? (
            <EmptyState icon="magnifyingglass" title="No matches" body={`Nothing in your chats matches “${search}”.`} />
          ) : (
            <EmptyState
              icon="bubble.left.and.bubble.right"
              title="No chats yet"
              body="Start a conversation with an on-device model or one of your own cloud keys."
              action={<Button title="New chat" icon="square.and.pencil" onPress={() => void newChat()} />}
            />
          )
        }
        ItemSeparatorComponent={() => <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.separator, marginLeft: space.lg }} />}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => router.push(`/chat/${item.id}`)}
            onLongPress={() => remove(item)}
            style={({ pressed }) => ({ backgroundColor: pressed ? c.surfaceAlt : c.bg, paddingHorizontal: space.lg, paddingVertical: space.md })}
          >
            <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
              <T variant="headline" numberOfLines={1} style={{ flex: 1 }}>
                {item.title}
              </T>
              <T variant="footnote" color="textTertiary" style={{ marginLeft: space.sm }}>
                {streams[item.id] && !streams[item.id]?.done ? 'Replying…' : relativeTime(item.updatedAt, now)}
              </T>
            </View>
            {item.preview ? (
              <T variant="callout" color="textSecondary" numberOfLines={2} style={{ marginTop: 2 }}>
                {item.preview}
              </T>
            ) : null}
            {item.models.length > 0 ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: space.sm }}>
                {item.usedLocal ? <TargetBadge where="device" label="On device" /> : null}
                {item.usedLan ? <TargetBadge where="lan" /> : null}
                {item.usedCloud ? <TargetBadge where="cloud" /> : null}
                <T variant="caption" color="textTertiary" numberOfLines={1} style={{ flexShrink: 1, alignSelf: 'center' }}>
                  {item.models.join(' · ')}
                </T>
              </View>
            ) : null}
          </Pressable>
        )}
      />
    </>
  );
}

/** The current time, refreshed each minute and on return to the app, so "now" and "5m" age. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && setNow(Date.now()));
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, []);
  return now;
}
