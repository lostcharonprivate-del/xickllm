import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { DownloadPauseState } from 'expo-file-system';

import type { RamTier } from '@/lib/local/deviceTier';
import { zustandStorage } from '@/lib/storage/mmkv';

export interface InstalledModel {
  uri: string;
  sizeBytes: number;
  installedAt: number;
  lastUsedAt: number;
}

export type DownloadStatus =
  | 'downloading'
  | 'paused'
  /** Interrupted (app killed, network lost); resumes automatically when possible. */
  | 'interrupted'
  | 'waiting-for-wifi'
  | 'assembling'
  | 'verifying'
  | 'failed';

export interface DownloadState {
  status: DownloadStatus;
  completedChunks: number[];
  bytes: number;
  totalBytes: number;
  /** Resume data for the part that was in flight when paused. */
  pausedPart?: { index: number; state: DownloadPauseState };
  /** Parts already appended to the output file, in order (assembly resumes after them). */
  assembledChunks?: number;
  error?: string;
  updatedAt: number;
}

interface LocalModelsState {
  installed: Record<string, InstalledModel | undefined>;
  downloads: Record<string, DownloadState | undefined>;
  activeModelId: string | null;
  /** Resolved at launch, not persisted. */
  tier: RamTier;
  tierSource: string;
  setTier: (tier: RamTier, source: string) => void;
  setActive: (id: string | null) => void;
  markInstalled: (id: string, m: InstalledModel) => void;
  markUsed: (id: string) => void;
  removeInstalled: (id: string) => void;
  setDownload: (id: string, d: DownloadState | undefined) => void;
  patchDownload: (id: string, patch: Partial<DownloadState>) => void;
}

export const useLocalModels = create<LocalModelsState>()(
  persist(
    (set) => ({
      installed: {},
      downloads: {},
      activeModelId: null,
      tier: 8,
      tierSource: 'default',
      setTier: (tier, tierSource) => set({ tier, tierSource }),
      setActive: (activeModelId) => set({ activeModelId }),
      markInstalled: (id, m) =>
        set((s) => {
          const downloads = { ...s.downloads };
          delete downloads[id];
          return { installed: { ...s.installed, [id]: m }, downloads, activeModelId: s.activeModelId ?? id };
        }),
      markUsed: (id) =>
        set((s) => {
          const m = s.installed[id];
          return m ? { installed: { ...s.installed, [id]: { ...m, lastUsedAt: Date.now() } } } : {};
        }),
      removeInstalled: (id) =>
        set((s) => {
          const installed = { ...s.installed };
          delete installed[id];
          const remaining = Object.keys(installed);
          return { installed, activeModelId: s.activeModelId === id ? (remaining[0] ?? null) : s.activeModelId };
        }),
      setDownload: (id, d) =>
        set((s) => {
          const downloads = { ...s.downloads };
          if (d) downloads[id] = d;
          else delete downloads[id];
          return { downloads };
        }),
      patchDownload: (id, patch) =>
        set((s) => {
          const d = s.downloads[id];
          return d ? { downloads: { ...s.downloads, [id]: { ...d, ...patch, updatedAt: Date.now() } } } : {};
        }),
    }),
    {
      name: 'local-models',
      version: 1,
      storage: createJSONStorage(() => zustandStorage),
      partialize: (s) => ({ installed: s.installed, downloads: s.downloads, activeModelId: s.activeModelId }),
    },
  ),
);
