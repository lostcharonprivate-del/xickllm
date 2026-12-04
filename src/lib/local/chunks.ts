/**
 * Byte-range chunk planning for model downloads.
 *
 * iOS background URLSession transfers keep running while the app is suspended, but a download
 * task can't be re-attached to JavaScript after the app is terminated. Splitting the file into
 * ranged parts, and recording each finished part, means a kill, reboot or network loss costs at
 * most one part — never the multi-gigabyte whole (§11: no foreground-only downloads).
 */

export const DEFAULT_CHUNK_BYTES = 256 * 1024 * 1024;

export interface ChunkSpec {
  index: number;
  start: number;
  /** Inclusive, as in the HTTP Range header. */
  end: number;
}

export function planChunks(totalBytes: number, chunkBytes = DEFAULT_CHUNK_BYTES): ChunkSpec[] {
  if (totalBytes <= 0) return [];
  const chunks: ChunkSpec[] = [];
  for (let start = 0, index = 0; start < totalBytes; start += chunkBytes, index++) {
    chunks.push({ index, start, end: Math.min(start + chunkBytes, totalBytes) - 1 });
  }
  return chunks;
}

export const chunkLength = (c: ChunkSpec) => c.end - c.start + 1;

export function rangeHeader(c: ChunkSpec): string {
  return `bytes=${c.start}-${c.end}`;
}

/** Bytes already on disk: finished parts plus the in-flight part's progress. */
export function downloadedBytes(chunks: ChunkSpec[], completed: ReadonlySet<number>, inFlightBytes = 0): number {
  let n = 0;
  for (const c of chunks) if (completed.has(c.index)) n += chunkLength(c);
  return n + inFlightBytes;
}

export function nextChunk(chunks: ChunkSpec[], completed: ReadonlySet<number>): ChunkSpec | undefined {
  return chunks.find((c) => !completed.has(c.index));
}

/**
 * A part is only accepted at exactly its expected length. A server that ignored the Range
 * header returns the whole file (too long); a dropped connection leaves it short.
 */
export function validatePart(c: ChunkSpec, actualBytes: number): 'ok' | 'range-ignored' | 'short' {
  const expected = chunkLength(c);
  if (actualBytes === expected) return 'ok';
  return actualBytes > expected ? 'range-ignored' : 'short';
}

/** Waits before retrying a part after a temporary failure (a dropped or timed-out connection). */
const RETRY_DELAYS_MS = [5_000, 15_000, 45_000, 120_000, 300_000];

/** Backoff for the nth consecutive retry (0-based); stays at 5 minutes after the last step. */
export function retryDelayMs(attempt: number): number {
  return RETRY_DELAYS_MS[Math.min(Math.max(0, attempt), RETRY_DELAYS_MS.length - 1)]!;
}
