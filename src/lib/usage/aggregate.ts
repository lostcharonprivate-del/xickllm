/** Rolls usage rows up for the cost dashboard. Pure: everything is computed on-device. */

export interface UsageRow {
  createdAt: number;
  target: 'local' | 'cloud';
  providerLabel: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUSD: number;
  /** false when no price was known — surfaced so the user can set one. */
  priced: boolean;
}

export type UsageRange = 'day' | 'week' | 'month';

export interface UsageBucket {
  /** Local-time start of the bucket (ms). */
  start: number;
  label: string;
  costUSD: number;
  tokens: number;
}

export interface UsageSummary {
  rangeStart: number;
  totalCostUSD: number;
  totalTokens: number;
  cloudTurns: number;
  localTurns: number;
  /** Cloud models used in range with no known price ("Provider · model"). */
  unpricedModels: string[];
  byProvider: { label: string; target: 'local' | 'cloud'; costUSD: number; tokens: number; turns: number }[];
  byModel: { label: string; model: string; costUSD: number; tokens: number; turns: number }[];
  buckets: UsageBucket[];
}


export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * - day:   last 24 hours in 24 hourly buckets
 * - week:  last 7 days (today included) in daily buckets
 * - month: last 30 days in daily buckets
 */
export function summarizeUsage(rows: UsageRow[], range: UsageRange, now: number): UsageSummary {
  const buckets: UsageBucket[] = [];
  let rangeStart: number;
  if (range === 'day') {
    const hourStart = new Date(now);
    hourStart.setMinutes(0, 0, 0);
    rangeStart = hourStart.getTime() - 23 * 60 * 60 * 1000;
    for (let i = 0; i < 24; i++) {
      const start = rangeStart + i * 60 * 60 * 1000;
      buckets.push({ start, label: `${new Date(start).getHours()}h`, costUSD: 0, tokens: 0 });
    }
  } else {
    const days = range === 'week' ? 7 : 30;
    // By calendar, not (days - 1) × 24 h: across a DST change that would start every bucket an
    // hour off (23:00 or 01:00), mislabelling them and counting usage under the wrong day.
    const first = new Date(startOfDay(now));
    first.setDate(first.getDate() - (days - 1));
    rangeStart = first.getTime();
    for (let i = 0; i < days; i++) {
      // Walk by calendar day so DST shifts don't skew bucket boundaries.
      const d = new Date(rangeStart);
      d.setDate(d.getDate() + i);
      const start = d.getTime();
      buckets.push({ start, label: `${d.getMonth() + 1}/${d.getDate()}`, costUSD: 0, tokens: 0 });
    }
  }

  const providers = new Map<string, { label: string; target: 'local' | 'cloud'; costUSD: number; tokens: number; turns: number }>();
  const models = new Map<string, { label: string; model: string; costUSD: number; tokens: number; turns: number }>();
  const unpriced = new Set<string>();
  let totalCostUSD = 0;
  let totalTokens = 0;
  let cloudTurns = 0;
  let localTurns = 0;

  for (const row of rows) {
    if (row.createdAt < rangeStart || row.createdAt > now) continue;
    const tokens = row.inputTokens + row.outputTokens;
    totalCostUSD += row.costUSD;
    totalTokens += tokens;
    if (row.target === 'cloud') cloudTurns++;
    else localTurns++;
    if (row.target === 'cloud' && !row.priced) unpriced.add(`${row.providerLabel} · ${row.model}`);

    const p = providers.get(row.providerLabel) ?? { label: row.providerLabel, target: row.target, costUSD: 0, tokens: 0, turns: 0 };
    p.costUSD += row.costUSD;
    p.tokens += tokens;
    p.turns++;
    providers.set(row.providerLabel, p);

    const mk = `${row.providerLabel}\u0000${row.model}`;
    const m = models.get(mk) ?? { label: row.providerLabel, model: row.model, costUSD: 0, tokens: 0, turns: 0 };
    m.costUSD += row.costUSD;
    m.tokens += tokens;
    m.turns++;
    models.set(mk, m);

    let idx = -1;
    for (let i = buckets.length - 1; i >= 0; i--) {
      if (row.createdAt >= buckets[i]!.start) {
        idx = i;
        break;
      }
    }
    if (idx >= 0) {
      buckets[idx]!.costUSD += row.costUSD;
      buckets[idx]!.tokens += tokens;
    }
  }

  const byCost = <T extends { costUSD: number; tokens: number }>(a: T, b: T) => b.costUSD - a.costUSD || b.tokens - a.tokens;
  return {
    rangeStart,
    totalCostUSD,
    totalTokens,
    cloudTurns,
    localTurns,
    unpricedModels: [...unpriced].sort(),
    byProvider: [...providers.values()].sort(byCost),
    byModel: [...models.values()].sort(byCost),
    buckets,
  };
}
