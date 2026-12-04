import { router, Stack } from 'expo-router';
import { fetch as expoFetch } from 'expo/fetch';
import { useIncomingShare } from 'expo-sharing';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Banner, Button, EmptyState, Field, Screen, Section, T } from '@/components/ui';
import { APP_NAME } from '@/config/brand';
import { getRunner } from '@/lib/chat/engine';
import { getRepo } from '@/lib/db/client';
import { buildSharePrompt, htmlToText, SHARE_ACTIONS, sharedText, type ShareAction, type SharedContent } from '@/lib/share/content';
import { useRuntime } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';
import { space, useTheme } from '@/theme';

/** Enough of any page for its readable text; a huge or endless response can't exhaust memory. */
const MAX_PAGE_BYTES = 2_000_000;

async function readCapped(res: { body: ReadableStream<Uint8Array> | null; text(): Promise<string> }, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return (await res.text()).slice(0, maxBytes);
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    while (bytes < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return text;
}

/** Fetches a shared web page directly from this device and extracts its readable text. */
async function loadPage(url: string, signal: AbortSignal): Promise<SharedContent> {
  const res = await expoFetch(url, { signal, headers: { Accept: 'text/html,text/plain;q=0.9' } });
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !/text\/(html|plain)/.test(type)) return sharedText('', { url });
  const body = await readCapped(res, MAX_PAGE_BYTES);
  if (type.includes('text/plain')) return sharedText(body, { url });
  const { title, text } = htmlToText(body);
  return sharedText(text, { title, url });
}

/**
 * Target of the Share Extension (`<scheme>://expo-sharing`): text or a link shared from any app.
 * Picking an action starts an ordinary chat — the same routing, consent and cost rules apply.
 */
export default function IncomingShare() {
  const { c } = useTheme();
  const { sharedPayloads, clearSharedPayloads } = useIncomingShare();
  const [resolved, setResolved] = useState<{ value: string; content: SharedContent } | null>(null);
  const [question, setQuestion] = useState('');

  // Safari and others share the page's title as text next to its URL: the URL is the content.
  const payload = sharedPayloads.find((p) => p.shareType === 'url') ?? sharedPayloads.find((p) => p.shareType === 'text');
  const content = payload && resolved?.value === payload.value ? resolved.content : null;
  const loading = !!payload && content === null;

  const payloadValue = payload?.value;
  const payloadType = payload?.shareType;
  useEffect(() => {
    if (payloadValue === undefined) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const value = payloadValue.trim();
    const isLink = payloadType === 'url' || /^https?:\/\/\S+$/i.test(value);
    (isLink && /^https?:\/\//i.test(value) ? loadPage(value, controller.signal) : Promise.resolve(sharedText(value)))
      .catch(() => sharedText('', { url: value }))
      .then((c) => setResolved({ value: payloadValue, content: c }))
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [payloadValue, payloadType]);

  // One chat per share: a double tap (or Return then Ask) must not create two and send twice.
  const starting = useRef(false);
  const start = async (prompt: string) => {
    if (starting.current) return;
    starting.current = true;
    const repo = await getRepo();
    const conv = await repo.createConversation({ selection: useSettings.getState().defaultSelection });
    useRuntime.getState().bump(conv.id);
    clearSharedPayloads();
    router.replace(`/chat/${conv.id}`);
    void getRunner().then((r) => r.send(conv.id, prompt));
  };

  const hasText = !!content?.text;

  return (
    <Screen>
      <Stack.Screen options={{ title: `Shared with ${APP_NAME}`, presentation: 'modal' }} />
      {loading ? (
        <View style={{ padding: space.xxl, alignItems: 'center' }}>
          <ActivityIndicator />
          <T variant="footnote" color="textSecondary" style={{ marginTop: space.md }}>
            Reading what you shared…
          </T>
        </View>
      ) : !payload ? (
        <EmptyState icon="square.and.pencil" title="Nothing to open" body="Share text or a link from another app to start a chat with it." />
      ) : (
        <>
          <View style={{ margin: space.lg, padding: space.lg, borderRadius: 12, backgroundColor: c.surface }}>
            {content?.title ? <T variant="headline">{content.title}</T> : null}
            {content?.url ? (
              <T variant="footnote" color="textTertiary" numberOfLines={1}>
                {content.url}
              </T>
            ) : null}
            <T color="textSecondary" numberOfLines={6} style={{ marginTop: content?.title || content?.url ? space.sm : 0 }}>
              {hasText ? content!.text : 'No readable text was found. The link itself will be sent.'}
            </T>
          </View>
          {content?.truncated ? (
            <Banner icon="info.circle" tone="info" title="Long content was shortened" body="Only the first part is sent, so it fits on-device models too." />
          ) : null}
          <Section title="What should I do with it?">
            {SHARE_ACTIONS.map((a) => (
              <Button
                key={a.id}
                kind="plain"
                title={a.label}
                style={{ justifyContent: 'flex-start', paddingHorizontal: space.lg }}
                onPress={() => void start(buildSharePrompt(a.id as ShareAction, content ?? sharedText(payload.value)))}
              />
            ))}
          </Section>
          <Section title="Or ask about it">
            <Field placeholder="Your question" value={question} onChangeText={setQuestion} autoCapitalize="sentences" returnKeyType="send" onSubmitEditing={() => question.trim() && void start(buildSharePrompt({ question }, content ?? sharedText(payload.value)))} />
          </Section>
          <Button
            title="Ask"
            disabled={!question.trim()}
            onPress={() => void start(buildSharePrompt({ question }, content ?? sharedText(payload.value)))}
            style={{ marginHorizontal: space.lg, marginTop: space.lg }}
          />
          <T variant="footnote" color="textTertiary" style={{ margin: space.lg }}>
            Links are fetched directly from this device. Where the chat runs follows your model choice and routing rules.
          </T>
        </>
      )}
    </Screen>
  );
}
