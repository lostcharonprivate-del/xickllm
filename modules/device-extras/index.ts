import { requireOptionalNativeModule, type EventSubscription } from 'expo';

export type ThermalState = 'nominal' | 'fair' | 'serious' | 'critical' | 'unknown';

interface DeviceExtrasNative {
  getThermalState(): ThermalState;
  isLowPowerModeEnabled(): boolean;
  /** Absent in builds that predate it. */
  getAvailableDiskSpace?(): number;
  excludeFromBackup(uri: string): boolean;
  isExcludedFromBackup(uri: string): boolean;
  addListener(event: 'onThermalStateChange', listener: (e: { state: ThermalState }) => void): EventSubscription;
}

// Optional so JS-only environments (tests, web) degrade instead of crashing.
const native = requireOptionalNativeModule<DeviceExtrasNative>('DeviceExtras');

export const isAvailable = native != null;

export function getThermalState(): ThermalState {
  return native?.getThermalState() ?? 'unknown';
}

export function isLowPowerModeEnabled(): boolean {
  return native?.isLowPowerModeEnabled() ?? false;
}

/**
 * Free space available for a large download, counting purgeable storage the OS clears on demand
 * (expo-file-system's figure leaves that out on iOS). null when unknown.
 */
export function getAvailableDiskSpace(): number | null {
  const bytes = native?.getAvailableDiskSpace?.();
  return typeof bytes === 'number' && bytes >= 0 ? bytes : null;
}

/** Marks a file or directory as excluded from iCloud/device backup. */
export function excludeFromBackup(uri: string): boolean {
  return native?.excludeFromBackup(uri) ?? false;
}

export function addThermalStateListener(listener: (state: ThermalState) => void): EventSubscription | null {
  return native?.addListener('onThermalStateChange', (e) => listener(e.state)) ?? null;
}
