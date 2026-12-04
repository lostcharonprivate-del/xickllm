/**
 * RAM tier resolution. iOS exposes no public "how much RAM" API for product decisions, so a
 * static hardware-identifier table is the primary source (§9). Two fallbacks keep new hardware
 * working before the table is updated: the marketing name, then the OS-reported physical memory.
 */

export type RamTier = 4 | 6 | 8 | 12 | 16;

export interface DeviceSignals {
  /** e.g. "iPhone17,1" (expo-device `modelId`). */
  modelId?: string | null;
  /** e.g. "iPhone 16 Pro" (expo-device `modelName`). */
  modelName?: string | null;
  /** Bytes (expo-device `totalMemory`). */
  totalMemory?: number | null;
}

export interface TierResolution {
  tier: RamTier;
  source: 'identifier' | 'name' | 'memory' | 'default';
}

/** Hardware identifier → RAM (GB). `null` = ambiguous (RAM depends on storage config). */
const IDENTIFIER_RAM: Record<string, number | null> = {
  // iPhone 12 / 13 generation
  'iPhone13,1': 4, 'iPhone13,2': 4, 'iPhone13,3': 6, 'iPhone13,4': 6,
  'iPhone14,4': 4, 'iPhone14,5': 4, 'iPhone14,2': 6, 'iPhone14,3': 6, 'iPhone14,6': 4,
  // iPhone 14 series
  'iPhone14,7': 6, 'iPhone14,8': 6, 'iPhone15,2': 6, 'iPhone15,3': 6,
  // iPhone 15 series
  'iPhone15,4': 6, 'iPhone15,5': 6, 'iPhone16,1': 8, 'iPhone16,2': 8,
  // iPhone 16 series + 16e
  'iPhone17,1': 8, 'iPhone17,2': 8, 'iPhone17,3': 8, 'iPhone17,4': 8, 'iPhone17,5': 8,
  // iPhone 17 series, iPhone Air, 17e
  'iPhone18,1': 12, 'iPhone18,2': 12, 'iPhone18,3': 8, 'iPhone18,4': 12, 'iPhone18,5': 8,
  // M-series iPad Pro: 8 GB or 16 GB depending on storage tier → resolve from reported memory
  'iPad16,3': null, 'iPad16,4': null, 'iPad16,5': null, 'iPad16,6': null,
  'iPad17,1': null, 'iPad17,2': null, 'iPad17,3': null, 'iPad17,4': null,
};

/** Marketing-name patterns for devices newer than the identifier table. First match wins. */
const NAME_RAM: [RegExp, number][] = [
  [/iPhone (1[89]|[2-9]\d) Pro/i, 12],
  [/iPhone Air/i, 12],
  [/iPhone 17 Pro/i, 12],
  [/iPhone (1[7-9]|[2-9]\d)e?\b/i, 8],
  [/iPhone 1[56] Pro|iPhone 16/i, 8],
  [/iPhone 1[45]/i, 6],
];

export function tierFromGB(gb: number): RamTier {
  if (gb >= 15) return 16;
  if (gb >= 11) return 12;
  if (gb >= 7) return 8;
  if (gb >= 5.5) return 6;
  return 4;
}

/** OS-reported physical memory is slightly under the marketing figure (e.g. 7.5 GiB on 8 GB). */
function gbFromBytes(bytes: number): number {
  return bytes / 1024 ** 3 + 0.5;
}

export function resolveRamTier(signals: DeviceSignals): TierResolution {
  const id = signals.modelId ?? undefined;
  if (id && id in IDENTIFIER_RAM) {
    const gb = IDENTIFIER_RAM[id];
    if (gb != null) return { tier: tierFromGB(gb), source: 'identifier' };
    if (signals.totalMemory) return { tier: tierFromGB(gbFromBytes(signals.totalMemory)), source: 'memory' };
  }
  if (signals.modelName) {
    for (const [pattern, gb] of NAME_RAM) {
      if (pattern.test(signals.modelName)) return { tier: tierFromGB(gb), source: 'name' };
    }
  }
  if (signals.totalMemory) return { tier: tierFromGB(gbFromBytes(signals.totalMemory)), source: 'memory' };
  // Unknown hardware with no memory signal: plan for the mass-market tier's floor.
  return { tier: 6, source: 'default' };
}

export const TIER_LABEL: Record<RamTier, string> = {
  4: '4 GB',
  6: '6 GB',
  8: '8 GB',
  12: '12 GB',
  16: '16 GB',
};

/**
 * Memory an app can realistically hold for model weights + KV cache with the
 * increased-memory-limit entitlement, in GB. Deliberately conservative: jetsam kills are the
 * worst possible local-inference experience.
 */
export const USABLE_MODEL_MEMORY_GB: Record<RamTier, number> = {
  4: 1.6,
  6: 3.0,
  8: 4.5,
  12: 7.5,
  16: 10.5,
};

/** Default context window per tier; larger contexts cost KV-cache memory. */
export const DEFAULT_CONTEXT_TOKENS: Record<RamTier, number> = {
  4: 2048,
  6: 4096,
  8: 4096,
  12: 8192,
  16: 8192,
};
