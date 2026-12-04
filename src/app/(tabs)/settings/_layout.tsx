import { Stack } from 'expo-router';

import { largeTitleHeader } from '@/theme';

export default function SettingsStack() {
  return <Stack screenOptions={largeTitleHeader} />;
}
