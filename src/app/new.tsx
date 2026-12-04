import { router } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { getRepo } from '@/lib/db/client';
import { useRuntime } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';
import { useTheme } from '@/theme';

/** Deep-link target for the widget and Shortcuts: `<scheme>://new` opens a fresh chat. */
export default function NewChatRoute() {
  const { c } = useTheme();
  useEffect(() => {
    void (async () => {
      const conv = await (await getRepo()).createConversation({ selection: useSettings.getState().defaultSelection });
      useRuntime.getState().bump(conv.id);
      router.replace(`/chat/${conv.id}`);
    })();
  }, []);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg }}>
      <ActivityIndicator />
    </View>
  );
}
