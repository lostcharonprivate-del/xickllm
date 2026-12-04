/**
 * When to start and update Live Activities. iOS rate-limits Live Activity updates, and every update
 * costs battery, so progress is pushed only when it visibly changes.
 */

/** Replies shorter than this never get a Live Activity. */
export const REPLY_ACTIVITY_AFTER_MS = 8_000;

export interface LastPush {
  progress: number | null;
  detail: string;
  at: number;
}

export function shouldPush(last: LastPush | null, next: { progress: number | null; detail: string }, now: number): boolean {
  if (!last) return true;
  if (next.progress !== null && last.progress !== null && Math.abs(next.progress - last.progress) >= 0.02) return true;
  if ((next.progress === null) !== (last.progress === null)) return true;
  // Text-only changes (token counts) at most every 10 s; anything at least every 30 s.
  if (next.detail !== last.detail && now - last.at >= 10_000) return true;
  return now - last.at >= 30_000;
}

export function downloadDetail(bytes: number, total: number): string {
  const gb = (n: number) => (n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1);
  return `${gb(bytes)} of ${gb(total)} GB`;
}
