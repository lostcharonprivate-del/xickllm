import * as Network from 'expo-network';

import { pauseForCellular, resumePendingDownloads } from '@/lib/local/downloader';
import { useRuntime } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';

export function applyNetwork(state: Network.NetworkState) {
  const connected = state.isConnected ?? false;
  const online = connected && state.isInternetReachable !== false;
  // Only cellular is metered. A VPN reports its own type (VPN or UNKNOWN) while on Wi-Fi, and
  // treating that as cellular would keep Wi-Fi-only downloads from ever starting.
  const onWifi = connected && state.type !== Network.NetworkStateType.CELLULAR;
  const was = useRuntime.getState();
  useRuntime.getState().set({ online, connected, onWifi });
  // Wi-Fi dropped mid-download: the Wi-Fi-only policy pauses, and Wi-Fi coming back resumes.
  if (connected && !onWifi && !useSettings.getState().downloadOverCellular) void pauseForCellular();
  if ((online && !was.online) || (onWifi && !was.onWifi)) void resumePendingDownloads();
}

/** Reads the network state now: the background task can run before the app has read it. */
export async function refreshNetwork(): Promise<void> {
  applyNetwork(await Network.getNetworkStateAsync());
}
