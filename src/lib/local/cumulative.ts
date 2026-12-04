/**
 * llama.rn reports parsed content cumulatively (the chat parser re-parses the whole output each
 * token, e.g. to strip reasoning tags). Convert that into append-only deltas; if the parser ever
 * rewrites earlier text, emit a snapshot so the UI replaces rather than appends.
 */
export type CumulativeStep = { kind: 'none' } | { kind: 'append'; text: string } | { kind: 'snapshot'; text: string };

export function diffCumulative(prev: string, next: string): CumulativeStep {
  if (next === prev) return { kind: 'none' };
  if (next.startsWith(prev)) return { kind: 'append', text: next.slice(prev.length) };
  return { kind: 'snapshot', text: next };
}

/**
 * Detects sustained slow-down during local generation — the visible symptom of thermal
 * throttling — so the UI can say "device is warm, generation slowed" instead of looking frozen.
 */
export class ThroughputMonitor {
  private samples: { t: number; tokens: number }[] = [];
  private peak = 0;
  private slowSince: number | null = null;
  private total = 0;
  private startedAt: number | null = null;

  constructor(
    private readonly opts = { windowMs: 3000, warmupMs: 2500, dropRatio: 0.55, sustainMs: 2500 },
  ) {}

  /** Record `n` new tokens at time `t` (ms). Returns current throughput and throttle state. */
  record(t: number, n = 1): { tokensPerSecond: number; throttled: boolean } {
    this.startedAt ??= t;
    this.total += n;
    this.samples.push({ t, tokens: this.total });
    while (this.samples.length > 2 && t - this.samples[0]!.t > this.opts.windowMs) this.samples.shift();
    const first = this.samples[0]!;
    const span = t - first.t;
    const rate = span > 0 ? ((this.total - first.tokens) / span) * 1000 : 0;
    if (t - this.startedAt < this.opts.warmupMs) return { tokensPerSecond: rate, throttled: false };
    this.peak = Math.max(this.peak, rate);
    if (this.peak > 0 && rate < this.peak * this.opts.dropRatio) {
      this.slowSince ??= t;
    } else {
      this.slowSince = null;
    }
    return { tokensPerSecond: rate, throttled: this.slowSince !== null && t - this.slowSince >= this.opts.sustainMs };
  }
}
