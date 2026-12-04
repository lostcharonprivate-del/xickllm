import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

import { resumePendingDownloads } from '@/lib/local/downloader';
import { refreshNetwork } from '@/lib/network';

/**
 * iOS gives no guaranteed background time. Two mechanisms keep model downloads moving:
 *  1. Each part is a background URLSession transfer, which the OS continues while suspended.
 *  2. This BGTask runs when iOS grants time (often overnight on power + Wi-Fi) and queues the
 *     next parts of any unfinished download.
 * Must be defined at module scope, before the app renders.
 */
export const DOWNLOAD_TASK = 'model-downloads';

TaskManager.defineTask(DOWNLOAD_TASK, async () => {
  try {
    await refreshNetwork(); // so the Wi-Fi-only policy sees the real connection
    await resumePendingDownloads();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerBackgroundWork(): Promise<void> {
  const status = await BackgroundTask.getStatusAsync();
  if (status !== BackgroundTask.BackgroundTaskStatus.Available) return;
  if (!(await TaskManager.isTaskRegisteredAsync(DOWNLOAD_TASK))) {
    await BackgroundTask.registerTaskAsync(DOWNLOAD_TASK, { minimumInterval: 15 });
  }
}
