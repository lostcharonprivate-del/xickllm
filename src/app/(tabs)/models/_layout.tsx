import { Stack } from 'expo-router';

import { largeTitleHeader } from '@/theme';

export default function ModelsStack() {
  return <Stack screenOptions={largeTitleHeader} />;
}
