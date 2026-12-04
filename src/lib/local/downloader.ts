import { Directory, DownloadTask, File, FileMode, Paths, type DownloadPauseState, type NetworkTaskSessionType } from 'expo-file-system';
import { excludeFromBackup, getAvailableDiskSpace } from 'device-extras';
import { AppState, Platform } from 'react-native';

import { useLocalModels, type DownloadState, type DownloadStatus } from '@/stores/localModels';
import { useRuntime } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';

import { getLocalModel, LOCAL_MODELS, modelDownloadUrl, type LocalModel } from './catalog';
import { chunkLength, downloadedBytes, nextChunk, planChunks, rangeHeader, retryDelayMs, validatePart, type ChunkSpec } from './chunks';
import { localEngine } from './llamaEngine';
import { planEviction } from './storage';

/** Decimal, like the budget's "12 GB" label and formatBytes. */
const GB = 1e9;
const COPY_BLOCK = 8 * 1024 * 1024;

/** Models live in Documents (not Caches, which iOS may purge), excluded from backup. */
function modelsDir(): Directory {
  const dir = new Directory(Paths.document, 'models');
  if (!dir.exists) dir.create({ intermediates: true });
  excludeFromBackup(dir.uri);
  return dir;
}

const partsDir = (id: string) => new Directory(modelsDir(), `${id}.parts`);
const finalFile = (m: LocalModel) => new File(modelsDir(), m.file);

type ActiveDownload = {
  task: DownloadTask | null;
  controller: AbortController;
  /** Why the running part is being paused: the user, Wi-Fi, or a move to the other session. */
  pauseAs: DownloadStatus | 'handover' | null;
  /** The session the running part uses. */
  session: NetworkTaskSessionType;
};
const active = new Map<string, ActiveDownload>();

/** Automatic retries after temporary failures, per model: consecutive attempts and the pending timer. */
const retries = new Map<string, { attempt: number; timer: ReturnType<typeof setTimeout> | null }>();

/**
 * A part failed temporarily (a connection timed out or dropped) while the network may well be fine,
 * so no connectivity change will come to resume it: try again by itself, backing off.
 */
function scheduleRetry(modelId: string) {
  const r = retries.get(modelId) ?? { attempt: 0, timer: null };
  if (r.timer) clearTimeout(r.timer);
  const delay = retryDelayMs(r.attempt);
  r.attempt++;
  r.timer = setTimeout(() => {
    r.timer = null;
    const d = useLocalModels.getState().downloads[modelId];
    // Offline: the reconnect resumes it (bootstrap's network listener). Paused or cancelled: leave it.
    if (d?.status !== 'interrupted' || !useRuntime.getState().online) return;
    void startDownload(modelId).then((res) => {
      if (!res.ok && res.reason !== 'cellular' && res.reason !== 'already-installed') update(modelId, { status: 'interrupted', error: res.message });
    });
  }, delay);
  retries.set(modelId, r);
}

function clearRetry(modelId: string) {
  const r = retries.get(modelId);
  if (r?.timer) clearTimeout(r.timer);
  retries.delete(modelId);
}

/**
 * iOS throttles background URLSession transfers hard: measured in the simulator, a background
 * session moved 0.9 MB/s where a foreground one moved 6.5 MB/s on the same connection, and
 * parallel tasks didn't help. So while the app is open a part downloads in a foreground session,
 * and it moves to the background session (same bytes, through resume data) when the app is left,
 * so downloads still continue while suspended. Android keeps one session: its native resume can't
 * continue a ranged part.
 */
function sessionFor(): NetworkTaskSessionType {
  if (Platform.OS !== 'ios') return 'background';
  return AppState.currentState === 'active' ? 'foreground' : 'background';
}

if (Platform.OS === 'ios') {
  AppState.addEventListener('change', (state) => {
    // 'inactive' (Control Center, the app switcher) is brief: no move for that.
    if (state !== 'active' && state !== 'background') return;
    const wanted = sessionFor();
    for (const entry of active.values()) {
      if (entry.task && entry.session !== wanted && entry.pauseAs === null) {
        entry.pauseAs = 'handover';
        void entry.task.pauseAsync().catch(() => undefined);
      }
    }
  });
}

function update(id: string, patch: Partial<DownloadState>) {
  useLocalModels.getState().patchDownload(id, patch);
}

/** On a metered (cellular) connection with cellular downloads turned off. */
function cellularBlocked(): boolean {
  const { onWifi, connected } = useRuntime.getState();
  return connected && !onWifi && !useSettings.getState().downloadOverCellular;
}

/** Free space for the download, counting purgeable storage where the platform reports it. */
function freeDiskBytes(): number {
  return getAvailableDiskSpace() ?? Paths.availableDiskSpace;
}

export type StartResult =
  | { ok: true }
  | { ok: false; reason: 'no-space' | 'cellular' | 'unknown-model' | 'already-installed'; message: string; evictable?: string[] };

/**
 * Checks space (evicting least-recently-used models if the budget requires it) and starts or
 * resumes a download. Safe to call repeatedly; a running download is left alone.
 */
export async function startDownload(modelId: string, opts: { allowEviction?: boolean } = {}): Promise<StartResult> {
  const model = getLocalModel(modelId);
  if (!model) return { ok: false, reason: 'unknown-model', message: 'Unknown model.' };
  const store = useLocalModels.getState();
  if (store.installed[modelId]) return { ok: false, reason: 'already-installed', message: 'Already installed.' };
  if (active.has(modelId)) return { ok: true };

  const { storageBudgetGB } = useSettings.getState();
  const already = downloadedBytes(planChunks(model.sizeBytes), new Set(store.downloads[modelId]?.completedChunks ?? []));
  // Other unfinished downloads will need their remaining bytes too; each check counts them.
  const othersRemaining = Object.entries(store.downloads).reduce(
    (n, [id, d]) => (id !== modelId && d && d.status !== 'failed' ? n + Math.max(0, d.totalBytes - d.bytes) : n),
    0,
  );
  const plan = planEviction({
    installed: Object.entries(store.installed).flatMap(([id, m]) => (m ? [{ id, sizeBytes: m.sizeBytes, lastUsedAt: m.lastUsedAt }] : [])),
    incomingBytes: model.sizeBytes - already + othersRemaining,
    budgetBytes: storageBudgetGB * GB,
    freeDiskBytes: freeDiskBytes(),
    protectedIds: new Set([store.activeModelId, localEngine.loadedModelId].filter((x): x is string => !!x)),
  });
  if (!plan.possible) {
    return { ok: false, reason: 'no-space', message: 'Not enough free space on this device for this model.' };
  }
  if (plan.evict.length > 0) {
    if (!opts.allowEviction) {
      return {
        ok: false,
        reason: 'no-space',
        message: 'This download needs space used by older models.',
        evictable: plan.evict.map((m) => m.id),
      };
    }
    for (const m of plan.evict) await deleteModel(m.id);
  }

  // Space is checked first, so a download that can't fit never sits in "Waiting for Wi-Fi".
  if (cellularBlocked()) {
    ensureState(model);
    update(modelId, { status: 'waiting-for-wifi' });
    return { ok: false, reason: 'cellular', message: 'Waiting for Wi-Fi. You can allow cellular downloads in Settings.' };
  }

  ensureState(model);
  void run(model);
  return { ok: true };
}

function ensureState(model: LocalModel) {
  const store = useLocalModels.getState();
  if (!store.downloads[model.id]) {
    store.setDownload(model.id, {
      status: 'downloading',
      completedChunks: [],
      bytes: 0,
      totalBytes: model.sizeBytes,
      updatedAt: Date.now(),
    });
  }
}

async function run(model: LocalModel): Promise<void> {
  const controller = new AbortController();
  const entry: ActiveDownload = { task: null, controller, pauseAs: null, session: sessionFor() };
  active.set(model.id, entry);
  const chunks = planChunks(model.sizeBytes);
  const url = modelDownloadUrl(model);
  const dir = partsDir(model.id);
  if (!dir.exists) dir.create({ intermediates: true });
  update(model.id, { status: 'downloading', error: undefined });

  try {
    while (true) {
      const state = useLocalModels.getState().downloads[model.id];
      const completed = new Set(state?.completedChunks ?? []);
      const chunk = nextChunk(chunks, completed);
      if (!chunk) {
        if (await assembleAndVerify(model, chunks, dir)) break;
        continue; // parts went missing before they were assembled; fetch them again
      }
      // The Wi-Fi-only policy holds for every part, not just at the start: Wi-Fi can drop mid-file.
      if (cellularBlocked()) {
        update(model.id, { status: 'waiting-for-wifi' });
        return;
      }
      const done = await downloadPart(model, url, dir, chunk, chunks, completed, entry);
      if (!done) return; // paused or cancelled; state already saved
    }
  } catch (err) {
    if (controller.signal.aborted) return;
    const message = (err as Error)?.message ?? String(err);
    // Network loss mid-part: keep finished parts and resume later instead of failing the whole download.
    const transient = /network|offline|timed out|connection|cancel/i.test(message);
    update(model.id, { status: transient ? 'interrupted' : 'failed', error: transient ? undefined : message });
    if (transient) scheduleRetry(model.id);
  } finally {
    // A Cancel followed by a new Download can start another run before this one unwinds.
    if (active.get(model.id) === entry) active.delete(model.id);
  }
}

async function downloadPart(
  model: LocalModel,
  url: string,
  dir: Directory,
  chunk: ChunkSpec,
  chunks: ChunkSpec[],
  completed: Set<number>,
  entry: ActiveDownload,
): Promise<boolean> {
  // A pause asked for between parts (no task running then) still holds.
  if (entry.pauseAs === 'paused' || entry.pauseAs === 'waiting-for-wifi') {
    update(model.id, { status: entry.pauseAs });
    return false;
  }
  entry.pauseAs = null;
  const part = new File(dir, `${chunk.index}.part`);
  // A few store writes a second: each one persists the store and re-renders the progress UI.
  let lastProgressAt = 0;
  const onProgress = ({ bytesWritten }: { bytesWritten: number }) => {
    const now = Date.now();
    if (now - lastProgressAt < 250) return;
    lastProgressAt = now;
    update(model.id, { bytes: downloadedBytes(chunks, completed, bytesWritten) });
  };
  /** Starts the part (or continues it from resume data) in the session that fits right now. */
  const begin = (resume: DownloadPauseState | null) => {
    entry.session = sessionFor();
    const options = { onProgress, signal: entry.controller.signal, sessionType: entry.session };
    if (!resume && part.exists) part.delete();
    const task = resume ? DownloadTask.fromSavable(resume, options) : File.createDownloadTask(url, part, { ...options, headers: { Range: rangeHeader(chunk) } });
    entry.task = task;
    return { task, result: resume ? task.resumeAsync() : task.downloadAsync() };
  };
  /** Like begin(resume), but a resume that can't be used (stale after a relaunch) restarts the part. */
  const continueFrom = async (resume: DownloadPauseState) => {
    try {
      const run = begin(resume);
      return { task: run.task, result: await run.result };
    } catch (err) {
      if (entry.controller.signal.aborted) throw err;
      const run = begin(null);
      return { task: run.task, result: await run.result };
    }
  };

  const saved = useLocalModels.getState().downloads[model.id]?.pausedPart;
  let current: { task: DownloadTask; result: File | null };
  // Android's native resume re-sends the part's Range header next to its own, with the wrong
  // offset, so there a paused part starts over (at most one part is lost).
  if (saved && saved.index === chunk.index && Platform.OS !== 'android') {
    update(model.id, { pausedPart: undefined });
    current = await continueFrom(saved.state);
  } else {
    const run = begin(null);
    current = { task: run.task, result: await run.result };
  }
  // The app was opened or left mid-part: continue the same bytes in the other session.
  while (current.result === null && entry.pauseAs === 'handover') {
    entry.pauseAs = null;
    current = await continueFrom(current.task.savable());
  }
  const { task, result } = current;

  if (result === null) {
    // Paused (by the user, or for Wi-Fi): keep resume data so the part continues where it stopped.
    const status: DownloadStatus = entry.pauseAs && entry.pauseAs !== 'handover' ? entry.pauseAs : 'paused';
    try {
      update(model.id, { status, pausedPart: { index: chunk.index, state: task.savable() } });
    } catch {
      update(model.id, { status, pausedPart: undefined });
    }
    return false;
  }

  const verdict = validatePart(chunk, result.size);
  if (verdict === 'range-ignored' && chunks.length === 1 && result.size === model.sizeBytes) {
    // Single-part file: a full response is exactly what we wanted.
  } else if (verdict !== 'ok') {
    result.delete();
    throw new Error(
      verdict === 'range-ignored'
        ? 'The download server ignored the byte-range request.'
        : `Network connection lost (part ${chunk.index + 1} of ${chunks.length} incomplete).`,
    );
  }
  completed.add(chunk.index);
  retries.delete(model.id); // a part landed: the next temporary failure starts the backoff over
  update(model.id, {
    completedChunks: [...completed].sort((a, b) => a - b),
    bytes: downloadedBytes(chunks, completed),
  });
  return true;
}

/**
 * Appends the parts, in order, into the final file, then checks its SHA-256. Restartable: each
 * part is recorded as assembled before it's deleted (peak disk use stays at file size + one part),
 * so after a kill the next run continues at that offset. A part that went missing before it was
 * assembled is downloaded again: returns false so run() fetches it, true when finished.
 */
async function assembleAndVerify(model: LocalModel, chunks: ChunkSpec[], dir: Directory): Promise<boolean> {
  const state = useLocalModels.getState().downloads[model.id];
  const out = finalFile(model);
  let assembled = Math.min(state?.assembledChunks ?? 0, chunks.length);
  if (assembled > 0 && !out.exists) {
    // The assembled parts lived only in the output file, which is gone: fetch them again.
    const lost = new Set(chunks.slice(0, assembled).map((c) => c.index));
    const completed = (state?.completedChunks ?? []).filter((i) => !lost.has(i));
    update(model.id, { status: 'downloading', assembledChunks: 0, completedChunks: completed, bytes: downloadedBytes(chunks, new Set(completed)) });
    return false;
  }
  if (assembled < chunks.length) {
    const missing = chunks.slice(assembled).filter((c) => {
      const part = new File(dir, `${c.index}.part`);
      return !part.exists || part.size !== chunkLength(c);
    });
    if (missing.length > 0) {
      const lost = new Set(missing.map((c) => c.index));
      const completed = (state?.completedChunks ?? []).filter((i) => !lost.has(i));
      update(model.id, { status: 'downloading', completedChunks: completed, bytes: downloadedBytes(chunks, new Set(completed)) });
      return false;
    }
    update(model.id, { status: 'assembling' });
    if (assembled === 0) {
      if (out.exists) out.delete();
      out.create();
    }
    const writer = out.open(FileMode.ReadWrite);
    try {
      writer.offset = chunks.slice(0, assembled).reduce((n, c) => n + chunkLength(c), 0);
      for (const chunk of chunks.slice(assembled)) {
        const part = new File(dir, `${chunk.index}.part`);
        const reader = part.open(FileMode.ReadOnly);
        try {
          let remaining = chunkLength(chunk);
          while (remaining > 0) {
            const bytes = await reader.readBytes(Math.min(COPY_BLOCK, remaining));
            if (bytes.byteLength === 0) throw new Error(`Part ${chunk.index + 1} is shorter than expected.`);
            await writer.writeBytes(bytes);
            remaining -= bytes.byteLength;
          }
        } finally {
          reader.close();
        }
        assembled = chunk.index + 1;
        update(model.id, { assembledChunks: assembled }); // persisted before the part is deleted
        part.delete();
      }
    } finally {
      writer.close();
    }
  }
  if (dir.exists) dir.delete();

  update(model.id, { status: 'verifying' });
  const digest = (await out.digest('SHA-256')).toLowerCase();
  if (digest !== model.sha256) {
    out.delete();
    useLocalModels.getState().setDownload(model.id, {
      status: 'failed',
      completedChunks: [],
      bytes: 0,
      totalBytes: model.sizeBytes,
      error: 'The downloaded file didn’t match its published checksum and was deleted. Try again.',
      updatedAt: Date.now(),
    });
    return true;
  }
  excludeFromBackup(out.uri);
  useLocalModels.getState().markInstalled(model.id, {
    uri: out.uri,
    sizeBytes: model.sizeBytes,
    installedAt: Date.now(),
    lastUsedAt: Date.now(),
  });
  return true;
}

export async function pauseDownload(modelId: string, as: 'paused' | 'waiting-for-wifi' = 'paused'): Promise<void> {
  const entry = active.get(modelId);
  if (!entry?.task) return;
  entry.pauseAs = as;
  await entry.task.pauseAsync();
}

/** Wi-Fi dropped and cellular downloads are off: pause, to resume on Wi-Fi by itself. */
export async function pauseForCellular(): Promise<void> {
  await Promise.all([...active.keys()].map((id) => pauseDownload(id, 'waiting-for-wifi')));
}

export async function cancelDownload(modelId: string): Promise<void> {
  clearRetry(modelId);
  const entry = active.get(modelId);
  entry?.controller.abort();
  entry?.task?.cancel();
  active.delete(modelId);
  const dir = partsDir(modelId);
  if (dir.exists) dir.delete();
  // A download that failed during assembly or verification leaves a partial output file.
  const model = getLocalModel(modelId);
  if (model && !useLocalModels.getState().installed[modelId]) {
    const out = finalFile(model);
    if (out.exists) out.delete();
  }
  useLocalModels.getState().setDownload(modelId, undefined);
}

export async function deleteModel(modelId: string): Promise<void> {
  const model = getLocalModel(modelId);
  if (localEngine.loadedModelId === modelId) await localEngine.release();
  if (model) {
    const f = finalFile(model);
    if (f.exists) f.delete();
  }
  useLocalModels.getState().removeInstalled(modelId);
}

/**
 * At launch, when connectivity returns, and from the background task: continue any download
 * that was running when the app was suspended or killed. User-paused downloads stay paused.
 */
export async function resumePendingDownloads(): Promise<void> {
  const { downloads } = useLocalModels.getState();
  for (const [id, d] of Object.entries(downloads)) {
    if (!d || active.has(id)) continue;
    if (d.status === 'downloading' || d.status === 'interrupted' || d.status === 'waiting-for-wifi' || d.status === 'assembling' || d.status === 'verifying') {
      const r = await startDownload(id);
      // e.g. not enough space any more: show why, with Resume, instead of a Pause that does nothing.
      if (!r.ok && r.reason !== 'cellular' && r.reason !== 'already-installed') update(id, { status: 'interrupted', error: r.message });
    }
  }
}

/**
 * Launch check. The app's container path changes across updates and reinstalls, so a stored
 * absolute URI goes stale: each model is found again by its catalog file name and its URI rewritten.
 * One whose file is really gone (e.g. a restored backup) is removed from the list.
 */
export function reconcileInstalled(): void {
  const store = useLocalModels.getState();
  for (const [id, m] of Object.entries(store.installed)) {
    if (!m) continue;
    const model = getLocalModel(id);
    const file = model ? finalFile(model) : new File(m.uri);
    if (!file.exists) store.removeInstalled(id);
    else if (file.uri !== m.uri) store.markInstalled(id, { ...m, uri: file.uri });
  }
  void adoptOrphans().catch(() => undefined);
}

/**
 * Model files left on disk without a store entry (dropped by older builds when the container path
 * changed) are re-adopted, but only after their SHA-256 matches the catalog again; anything else
 * there is deleted so it doesn't take space invisibly.
 */
async function adoptOrphans(): Promise<void> {
  for (const model of LOCAL_MODELS) {
    const { installed, downloads } = useLocalModels.getState();
    if (installed[model.id] || downloads[model.id] || active.has(model.id)) continue;
    const file = finalFile(model);
    if (!file.exists) continue;
    const verified = file.size === model.sizeBytes && (await file.digest('SHA-256')).toLowerCase() === model.sha256;
    if (!verified) {
      file.delete();
      continue;
    }
    excludeFromBackup(file.uri);
    useLocalModels.getState().markInstalled(model.id, { uri: file.uri, sizeBytes: model.sizeBytes, installedAt: Date.now(), lastUsedAt: Date.now() });
  }
}

export function hasActiveDownloads(): boolean {
  return active.size > 0;
}
