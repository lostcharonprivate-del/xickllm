import { Stack } from 'expo-router';

import { largeTitleHeader } from '@/theme';

export default function ChatsStack() {
  return <Stack screenOptions={largeTitleHeader} />;
}
