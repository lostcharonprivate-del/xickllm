import { Platform } from 'react-native';
import Purchases, { type CustomerInfo } from 'react-native-purchases';
import RevenueCatUI, { PAYWALL_RESULT } from 'react-native-purchases-ui';

import { useEntitlements } from '@/stores/entitlements';
import { useSettings } from '@/stores/settings';

import { ENTITLEMENT_PRO, ENTITLEMENT_SYNC } from './gates';

/**
 * RevenueCat handles the one-time Pro unlock (Family Sharing is set on the App Store product)
 * and, later, the sync subscription. The SDK key is a public key; it's fine in the binary.
 * IAP needs a development build on a real device — not Expo Go, not the simulator.
 */
function apiKey(): string | null {
  // EXPO_PUBLIC_* vars are inlined by Metro at bundle time (static access only). Don't route them
  // through app.config `extra`: unset values come out of config evaluation as `{}`, not undefined.
  const key = Platform.OS === 'ios' ? process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY : process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;
  return typeof key === 'string' && key.trim().length > 0 ? key.trim() : null;
}

function apply(info: CustomerInfo) {
  useEntitlements.getState().set({
    isPro: info.entitlements.active[ENTITLEMENT_PRO] !== undefined,
    hasSync: info.entitlements.active[ENTITLEMENT_SYNC] !== undefined,
  });
}

export async function configurePurchases(): Promise<void> {
  const key = apiKey();
  if (!key) {
    useEntitlements.getState().set({ purchasesConfigured: false });
    return;
  }
  try {
    Purchases.configure({ apiKey: key });
  } catch {
    // A malformed key must not take down launch; the paywall explains purchases are unavailable.
    useEntitlements.getState().set({ purchasesConfigured: false });
    return;
  }
  useEntitlements.getState().set({ purchasesConfigured: true });
  Purchases.addCustomerInfoUpdateListener(apply);
  try {
    apply(await Purchases.getCustomerInfo());
  } catch {
    // Offline: keep the cached entitlement.
  }
}

export function isProActive(): boolean {
  return useEntitlements.getState().isPro || (__DEV__ && useSettings.getState().devSimulatePro);
}

/**
 * Returns true if Pro is (now) active. Presents RevenueCat's paywall when needed; when purchases
 * aren't configured in this build, routes to the in-app explainer instead.
 */
export async function requirePro(openFallback: () => void): Promise<boolean> {
  if (isProActive()) return true;
  if (!useEntitlements.getState().purchasesConfigured) {
    openFallback();
    return false;
  }
  const result = await RevenueCatUI.presentPaywallIfNeeded({ requiredEntitlementIdentifier: ENTITLEMENT_PRO, displayCloseButton: true });
  if (result === PAYWALL_RESULT.PURCHASED || result === PAYWALL_RESULT.RESTORED || result === PAYWALL_RESULT.NOT_PRESENTED) {
    try {
      apply(await Purchases.getCustomerInfo());
    } catch {
      // ignore
    }
  }
  return isProActive();
}

export async function restorePurchases(): Promise<boolean> {
  if (!useEntitlements.getState().purchasesConfigured) return false;
  apply(await Purchases.restorePurchases());
  return useEntitlements.getState().isPro;
}
