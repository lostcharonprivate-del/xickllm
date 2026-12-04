export interface DeleteAllDeps<E extends { instanceId: string; displayName: string }> {
  endpoints: E[];
  deleteKey: (instanceId: string) => Promise<void>;
  /** Updates the stores once the keys are handled: `kept` lists providers whose key is still there. */
  onKeysDeleted: (kept: E[]) => void;
  wipeDatabase: () => Promise<void>;
  removeExports: () => void;
}

/**
 * "Delete all data". The API keys go first, and every step runs even if another fails, so neither
 * a failure nor the app closing during the slower database wipe leaves a key behind. A provider
 * whose key couldn't be removed is kept, so the user can remove it again. Returns what didn't go,
 * in words for an alert; empty when everything was deleted.
 */
export async function deleteAllData<E extends { instanceId: string; displayName: string }>(
  deps: DeleteAllDeps<E>,
): Promise<{ kept: E[]; problems: string[] }> {
  const kept: E[] = [];
  for (const e of deps.endpoints) {
    try {
      await deps.deleteKey(e.instanceId);
    } catch {
      kept.push(e);
    }
  }
  const problems: string[] = [];
  if (kept.length) problems.push(`The API key for ${kept.map((e) => e.displayName).join(', ')} couldn’t be removed.`);
  try {
    deps.onKeysDeleted(kept);
  } catch {
    problems.push('Your provider list couldn’t be updated.');
  }
  try {
    await deps.wipeDatabase();
  } catch (e) {
    problems.push(`Your chats and usage history couldn’t be deleted (${(e as Error)?.message ?? String(e)}).`);
  }
  try {
    deps.removeExports();
  } catch {
    problems.push('Exported chat files couldn’t be removed.');
  }
  return { kept, problems };
}
