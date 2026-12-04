/** Storage budget and eviction policy for downloaded model weights. Pure. */

export interface InstalledModelInfo {
  id: string;
  sizeBytes: number;
  lastUsedAt: number;
}

export interface EvictionPlan {
  /** Models to delete, least recently used first. */
  evict: InstalledModelInfo[];
  freedBytes: number;
  /** False when even evicting everything unprotected can't make room. */
  possible: boolean;
}

/**
 * Makes room for `incomingBytes` under `budgetBytes`, and under the device's actual free space
 * minus a reserve (iOS gets unhappy below a few GB free). Protected models — the active one and
 * any in use — are never evicted.
 */
export function planEviction(opts: {
  installed: InstalledModelInfo[];
  incomingBytes: number;
  budgetBytes: number;
  freeDiskBytes: number;
  reserveBytes?: number;
  protectedIds?: ReadonlySet<string>;
}): EvictionPlan {
  const reserve = opts.reserveBytes ?? 2 * 1024 ** 3;
  const used = opts.installed.reduce((n, m) => n + m.sizeBytes, 0);
  const overBudget = used + opts.incomingBytes - opts.budgetBytes;
  const overDisk = opts.incomingBytes + reserve - opts.freeDiskBytes;
  const needed = Math.max(0, overBudget, overDisk);
  if (needed === 0) return { evict: [], freedBytes: 0, possible: true };

  const candidates = opts.installed
    .filter((m) => !opts.protectedIds?.has(m.id))
    .sort((a, b) => a.lastUsedAt - b.lastUsedAt);
  const evict: InstalledModelInfo[] = [];
  let freed = 0;
  for (const m of candidates) {
    if (freed >= needed) break;
    evict.push(m);
    freed += m.sizeBytes;
  }
  return { evict, freedBytes: freed, possible: freed >= needed };
}

/** Decimal units, as iOS and Android show storage, so sizes match Settings › Storage. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`;
  return `${bytes} B`;
}
