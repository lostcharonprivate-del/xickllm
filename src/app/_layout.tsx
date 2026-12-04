import '@/lib/background'; // background task must be defined at module scope

import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Appearance, View } from 'react-native';

import { AppIntentHandler } from '@/components/AppIntentHandler';
import { AppLock } from '@/components/AppLock';
import { PromptHost } from '@/components/PromptHost';
import { T } from '@/components/ui';
import { Wordmark } from '@/components/Wordmark';
import { bootstrap } from '@/lib/bootstrap';
import { useSettings } from '@/stores/settings';
import { useTheme } from '@/theme';

export default function RootLayout() {
  const [state, setState] = useState<'loading' | 'ready' | { error: string }>('loading');
  const themePref = useSettings((s) => s.theme);
  const { c, dark } = useTheme();

  useEffect(() => {
    Appearance.setColorScheme(themePref === 'system' ? 'unspecified' : themePref);
  }, [themePref]);

  useEffect(() => {
    bootstrap().then(
      () => setState('ready'),
      (e: unknown) => setState({ error: (e as Error)?.message ?? String(e) }),
    );
  }, []);

  if (state === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg }}>
        <Wordmark size={64} />
        <ActivityIndicator style={{ marginTop: 24 }} />
      </View>
    );
  }
  if (typeof state === 'object') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg, padding: 32 }}>
        <T variant="headline">Couldn’t open your data</T>
        <T color="textSecondary" style={{ marginTop: 8, textAlign: 'center' }}>
          {state.error}
        </T>
      </View>
    );
  }

  const navTheme = dark ? DarkTheme : DefaultTheme;
  return (
    <ThemeProvider value={{ ...navTheme, colors: { ...navTheme.colors, primary: c.accent, background: c.bg, card: c.surface } }}>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerBackButtonDisplayMode: 'minimal' }}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="chat/[id]" options={{ title: '' }} />
        <Stack.Screen name="conversation/[id]" options={{ presentation: 'modal', title: 'Chat settings' }} />
        <Stack.Screen name="provider/add" options={{ presentation: 'modal', title: 'Add provider' }} />
        <Stack.Screen name="provider/lan" options={{ presentation: 'modal', title: 'Your computer' }} />
        <Stack.Screen name="provider/[id]" options={{ title: 'Provider' }} />
        <Stack.Screen name="local-model/[id]" options={{ title: 'Model' }} />
        <Stack.Screen name="paywall" options={{ presentation: 'modal', title: 'Pro' }} />
        <Stack.Screen name="new" options={{ headerShown: false, animation: 'none' }} />
        <Stack.Screen name="expo-sharing" options={{ presentation: 'modal', title: 'Shared' }} />
      </Stack>
      <PromptHost />
      <AppIntentHandler />
      <AppLock />
    </ThemeProvider>
  );
}
