import { usePathname } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { create } from 'zustand';

import { APP_NAME } from '@/config/brand';
import { authenticate } from '@/lib/security/biometrics';
import { useSettings } from '@/stores/settings';
import { space, useTheme } from '@/theme';

import { Icon } from './Icon';
import { Button, T } from './ui';
import { Wordmark } from './Wordmark';

const GRACE_MS = 30_000;

/** Whether the lock cover is showing. Prompts wait behind it until the app is unlocked. */
export const useAppLocked = create<{ locked: boolean }>()(() => ({ locked: false }));

/** Optional Face ID lock on launch and on return after 30 s away. */
export function AppLock() {
  const { c } = useTheme();
  const enabled = useSettings((s) => s.appLock);
  const [locked, setLocked] = useState(enabled);
  const [attempt, setAttempt] = useState(0);
  const backgroundedAt = useRef<number | null>(null);
  const showLock = enabled && locked;
  const pathname = usePathname();
  const [raised, setRaised] = useState(0);
  // iOS photographs the screen for the app switcher as the app leaves, and keeps the picture on
  // disk. With App Lock on, that picture must show the cover, not a chat.
  const [obscured, setObscured] = useState(false);
  const covered = showLock || (enabled && obscured);

  useEffect(() => {
    useAppLocked.setState({ locked: showLock });
  }, [showLock]);

  useEffect(() => {
    if (!enabled) return;
    const sub = AppState.addEventListener('change', (state) => {
      setObscured(state !== 'active');
      if (state === 'background') backgroundedAt.current = Date.now();
      if (state === 'active' && backgroundedAt.current && Date.now() - backgroundedAt.current > GRACE_MS) {
        setLocked(true);
      }
    });
    return () => sub.remove();
  }, [enabled]);

  // Prompt whenever the lock appears, and again on each tap of Unlock.
  useEffect(() => {
    if (!showLock) return;
    let cancelled = false;
    void authenticate(`Unlock ${APP_NAME}`).then((r) => {
      if (!cancelled && r.ok) setLocked(false);
    });
    return () => {
      cancelled = true;
    };
  }, [showLock, attempt]);

  // On iOS the cover is a window-level overlay so it sits above modal screens. A screen presented
  // after it (a share, a widget or Siri link) is still added on top, so once that presentation has
  // started the cover is mounted again, which puts it back in front.
  useEffect(() => {
    if (!showLock || Platform.OS !== 'ios') return;
    const timer = setTimeout(() => setRaised((n) => n + 1), 500);
    return () => clearTimeout(timer);
  }, [showLock, pathname]);

  if (!covered) return null;
  const cover = (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center', padding: space.xxl }]}>
      <Wordmark size={64} />
      {showLock ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.sm }}>
            <Icon name="lock.fill" size={14} color={c.textSecondary} />
            <T variant="callout" color="textSecondary">
              Locked
            </T>
          </View>
          <Button title="Unlock" onPress={() => setAttempt((n) => n + 1)} style={{ marginTop: space.xl, alignSelf: 'stretch' }} />
        </>
      ) : null}
    </View>
  );
  if (Platform.OS !== 'ios') return cover;
  return (
    <FullWindowOverlay key={raised} unstable_accessibilityContainerViewIsModal>
      {cover}
    </FullWindowOverlay>
  );
}
