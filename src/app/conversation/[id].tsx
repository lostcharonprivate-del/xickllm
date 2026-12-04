import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';

import { Button, Field, Row, Screen, Section } from '@/components/ui';
import { stopConversation } from '@/lib/chat/engine';
import type { Conversation } from '@/lib/chat/types';
import { getRepo } from '@/lib/db/client';
import { useRuntime } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';
import { space } from '@/theme';

/** Per-conversation settings. The system prompt is stored in SQLite and survives restarts. */
export default function ConversationSettings() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const defaultPrompt = useSettings((s) => s.defaultSystemPrompt);
  const [conv, setConv] = useState<Conversation | null>(null);
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');

  useEffect(() => {
    void getRepo()
      .then((r) => r.getConversation(id))
      .then((c) => {
        setConv(c);
        setTitle(c?.title ?? '');
        setPrompt(c?.systemPrompt ?? '');
      });
  }, [id]);

  const save = async () => {
    await (await getRepo()).updateConversation(id, { title: title.trim() || 'New chat', systemPrompt: prompt.trim() ? prompt : null });
    useRuntime.getState().bump(id);
    router.back();
  };

  const remove = () =>
    Alert.alert('Delete this chat?', 'Messages are deleted from this device. This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await stopConversation(id); // a reply in progress stops spending and frees the engine
            await (await getRepo()).deleteConversation(id);
          } catch (e) {
            Alert.alert('Couldn’t delete this chat', (e as Error)?.message ?? String(e));
            return;
          } finally {
            useRuntime.getState().bump(id); // screens show what's stored, either way
          }
          router.dismissAll();
        },
      },
    ]);

  if (!conv) return <Screen>{null}</Screen>;
  return (
    <Screen>
      <Section title="Title">
        <Field value={title} onChangeText={setTitle} autoCapitalize="sentences" />
      </Section>
      <Section title="System prompt" footer="Applies to every model in this chat, on-device and cloud. Leave empty to use your default from Settings.">
        <Field value={prompt} onChangeText={setPrompt} placeholder={defaultPrompt} multiline autoCapitalize="sentences" style={{ minHeight: 120, textAlignVertical: 'top' }} />
      </Section>
      <Section>
        <Row label="Delete chat" destructive onPress={remove} />
      </Section>
      <Button title="Save" onPress={() => void save()} style={{ marginHorizontal: space.lg, marginTop: space.xl }} />
    </Screen>
  );
}
