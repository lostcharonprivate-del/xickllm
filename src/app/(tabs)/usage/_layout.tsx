import { Stack } from 'expo-router';

import { largeTitleHeader } from '@/theme';

export default function UsageStack() {
  return <Stack screenOptions={largeTitleHeader} />;
}
