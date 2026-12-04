import * as Device from 'expo-device';
import * as Network from 'expo-network';
import { AppState } from 'react-native';
import { addThermalStateListener, getThermalState } from 'device-extras';

import { registerBackgroundWork } from '@/lib/background';
import { getRepo } from '@/lib/db/client';
import { resolveRamTier } from '@/lib/local/deviceTier';
import { reconcileInstalled, resumePendingDownloads } from '@/lib/local/downloader';
import { applyNetwork } from '@/lib/network';
import { localEngine } from '@/lib/local/llamaEngine';
import { configurePurchases } from '@/lib/purchases/revenuecat';
import { startWidgetSync } from '@/lib/widgets/sync';
import { useLocalModels } from '@/stores/localModels';
import { useRuntime } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';

let started = false;

/** One-time startup. Everything here degrades gracefully: offline, no purchases key, no network. */
export async function bootstrap(): Promise<void> {
  if (started) return;
  started = true;

  const tier = resolveRamTier({ modelId: Device.modelId as string | null, modelName: Device.modelName, totalMemory: Device.totalMemory });
  useLocalModels.getState().setTier(tier.tier, tier.source);

  applyNetwork(await Network.getNetworkStateAsync());
  Network.addNetworkStateListener(applyNetwork);
  // Allowing cellular downloads lets the ones waiting for Wi-Fi go now.
  useSettings.subscribe((s, prev) => {
    if (s.downloadOverCellular && !prev.downloadOverCellular) void resumePendingDownloads();
  });

  useRuntime.getState().set({ thermal: getThermalState() });
  addThermalStateListener((thermal) => useRuntime.getState().set({ thermal }));

  // Under memory pressure, give the model's memory back when it isn't in use.
  AppState.addEventListener('memoryWarning', () => {
    if (!localEngine.isGenerating) void localEngine.release();
  });

  await getRepo(); // migrations + interrupted-reply recovery
  reconcileInstalled();
  void configurePurchases().catch(() => undefined); // entitlements fall back to the cached value
  void resumePendingDownloads();
  void registerBackgroundWork().catch(() => undefined);
  startWidgetSync();
}
