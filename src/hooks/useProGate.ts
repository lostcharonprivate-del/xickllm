import { router } from 'expo-router';
import { useCallback } from 'react';

import { requirePro } from '@/lib/purchases/revenuecat';

/** Resolves true when Pro is active; otherwise shows the paywall and resolves with the outcome. */
export function useProGate() {
  return useCallback(() => requirePro(() => router.push('/paywall')), []);
}
