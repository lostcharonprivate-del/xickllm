import { useEffect, type ReactNode } from 'react';
import { Keyboard, Linking, Modal, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';

import { consentCopy } from '@/lib/consent';
import { PROVIDERS } from '@/lib/providers/catalog';
import { usePrompts } from '@/stores/runtime';
import { radius, space, useTheme } from '@/theme';

import { useAppLocked } from './AppLock';
import { Icon } from './Icon';
import { Button, T } from './ui';

/**
 * A bottom sheet over a dimmed backdrop. On iOS an RN <Modal> is presented from the root view
 * controller, which UIKit refuses while a modal screen is showing, so the prompt would never appear
 * and the awaiting send would hang. FullWindowOverlay draws in the window, above modal screens.
 */
function Sheet({ children, onRequestClose }: { children: ReactNode; onRequestClose: () => void }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const sheet = (
    <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' }}>
      <View
        style={{
          maxHeight: '90%',
          backgroundColor: c.surface,
          borderTopLeftRadius: radius.lg,
          borderTopRightRadius: radius.lg,
          padding: space.xl,
          paddingBottom: insets.bottom + space.lg,
        }}
      >
        {children}
      </View>
    </View>
  );
  if (Platform.OS === 'ios') return <FullWindowOverlay unstable_accessibilityContainerViewIsModal>{sheet}</FullWindowOverlay>;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onRequestClose}>
      {sheet}
    </Modal>
  );
}

/**
 * Renders prompts the engine is awaiting. The consent sheet is the 5.1.2(i) disclosure: it names
 * the provider and states that message content leaves the device, before the first request.
 * Prompts wait while the app is locked, so nothing can be approved without unlocking.
 */
export function PromptHost() {
  const { c } = useTheme();
  const prompt = usePrompts((s) => s.queue[0]);
  const resolve = usePrompts((s) => s.resolveFirst);
  const locked = useAppLocked((s) => s.locked);
  const visible = !!prompt && !locked;

  // The keyboard's window sits above the app's, so an open keyboard would cover the sheet.
  useEffect(() => {
    if (visible) Keyboard.dismiss();
  }, [visible, prompt]);

  if (!prompt || locked) return null;

  if (prompt.kind === 'consent') {
    const copy = consentCopy(prompt.endpoint);
    const privacyUrl = PROVIDERS[prompt.endpoint.kind].privacyUrl;
    return (
      <Sheet onRequestClose={() => resolve(false)}>
        <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} alwaysBounceVertical={false}>
          <View style={{ width: 56, height: 56, borderRadius: radius.lg, backgroundColor: `${c.cloud}1F`, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="cloud.fill" size={28} color={c.cloud} />
          </View>
          <T variant="title" style={{ marginTop: space.lg }}>
            {copy.title}
          </T>
          {copy.body.map((p) => (
            <T key={p} color="textSecondary" style={{ marginTop: space.md }}>
              {p}
            </T>
          ))}
          {privacyUrl ? (
            <Button
              kind="plain"
              title={`Read ${prompt.endpoint.displayName}’s privacy policy`}
              onPress={() => void Linking.openURL(privacyUrl)}
              style={{ alignSelf: 'flex-start', marginTop: space.md }}
            />
          ) : null}
          <T variant="footnote" color="textTertiary" style={{ marginTop: space.md }}>
            You can withdraw this any time in Models &amp; Providers.
          </T>
        </ScrollView>
        <Button title={copy.allow} onPress={() => resolve(true)} style={{ marginTop: space.xl }} />
        <Button title={copy.deny} kind="secondary" onPress={() => resolve(false)} style={{ marginTop: space.sm }} />
      </Sheet>
    );
  }

  return (
    <Sheet onRequestClose={() => resolve(false)}>
      <T variant="headline">Send to {prompt.providerLabel}?</T>
      <T color="textSecondary" style={{ marginTop: space.sm }}>
        {prompt.modelLabel}: {prompt.reason}. This message and the conversation so far will leave this device.
      </T>
      <Button title="Send" onPress={() => resolve(true)} style={{ marginTop: space.lg }} />
      <Button title="Don’t send" kind="secondary" onPress={() => resolve(false)} style={{ marginTop: space.sm }} />
    </Sheet>
  );
}
