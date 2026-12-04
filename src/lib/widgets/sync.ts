import { Platform } from 'react-native';
import type { LiveActivity } from 'expo-widgets';

import { BRAND } from '@/config/brand';
import { getRepo } from '@/lib/db/client';
import { getLocalModel } from '@/lib/local/catalog';
import { isProActive } from '@/lib/purchases/revenuecat';
import progressActivity, { type ProgressActivityProps } from '@/widgets/ProgressActivity';
import quickAskWidget from '@/widgets/QuickAskWidget';
import { useEntitlements } from '@/stores/entitlements';
import { useLocalModels, type DownloadState } from '@/stores/localModels';
import { useRuntime, type LiveStream } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';

import { downloadDetail, REPLY_ACTIVITY_AFTER_MS, shouldPush, type LastPush } from './policy';

const url = (path: string) => `${BRAND.scheme}://${path}`;

type Tracked = { activity: LiveActivity<ProgressActivityProps>; last: LastPush; props: ProgressActivityProps };
const activities = new Map<string, Tracked>();

function enabled(): boolean {
  return Platform.OS === 'ios' && useSettings.getState().liveActivities && progressActivity !== null;
}

function push(key: string, props: ProgressActivityProps, deepLink: string) {
  const now = Date.now();
  const tracked = activities.get(key);
  try {
    if (!tracked) {
      if (!progressActivity) return;
      const activity = progressActivity.start(props, deepLink);
      activities.set(key, { activity, props, last: { progress: props.progress, detail: props.detail, at: now } });
      return;
    }
    if (!shouldPush(tracked.last, props, now) && props.state === tracked.props.state) return;
    tracked.props = props;
    tracked.last = { progress: props.progress, detail: props.detail, at: now };
    void tracked.activity.update(props).catch(() => undefined);
  } catch {
    // Live Activities disabled by the user in iOS Settings, or unsupported: nothing to show.
  }
}

function finish(key: string, props: ProgressActivityProps, dismissAfterMs: number) {
  const tracked = activities.get(key);
  if (!tracked) return;
  activities.delete(key);
  void tracked.activity.end({ after: new Date(Date.now() + dismissAfterMs) }, props).catch(() => undefined);
}

// ── Model downloads ──────────────────────────────────────────────────────────

function syncDownloads(downloads: Record<string, DownloadState | undefined>, installed: Record<string, unknown>) {
  for (const [id, d] of Object.entries(downloads)) {
    const key = `download:${id}`;
    const model = getLocalModel(id);
    if (!d || !model) continue;
    const base: ProgressActivityProps = {
      kind: 'download',
      title: `Downloading ${model.name}`,
      detail: downloadDetail(d.bytes, d.totalBytes),
      progress: d.totalBytes > 0 ? d.bytes / d.totalBytes : null,
      startedAt: d.updatedAt,
      state: 'running',
    };
    if (d.status === 'failed') {
      finish(key, { ...base, title: `${model.name} didn’t download`, detail: 'Open the app to retry', state: 'failed' }, 60_000);
    } else if (d.status === 'paused' || d.status === 'waiting-for-wifi' || d.status === 'interrupted') {
      if (activities.has(key)) {
        push(key, { ...base, state: 'paused', detail: d.status === 'waiting-for-wifi' ? 'Waiting for Wi-Fi' : `Paused · ${base.detail}` }, url(`local-model/${id}`));
      }
    } else if (d.status === 'verifying' || d.status === 'assembling') {
      if (activities.has(key) || enabled()) push(key, { ...base, detail: 'Verifying download…', progress: 1 }, url(`local-model/${id}`));
    } else if (enabled()) {
      push(key, base, url(`local-model/${id}`));
    }
  }
  // Downloads that disappeared from the store either finished or were cancelled.
  for (const key of [...activities.keys()].filter((k) => k.startsWith('download:'))) {
    const id = key.slice('download:'.length);
    if (downloads[id]) continue;
    const model = getLocalModel(id);
    const done = !!installed[id];
    const tracked = activities.get(key)!;
    if (done) {
      finish(key, { ...tracked.props, title: `${model?.name ?? 'Model'} is ready`, detail: 'Runs offline on this device', progress: 1, state: 'done' }, 5 * 60_000);
    } else {
      finish(key, { ...tracked.props, state: 'failed', detail: 'Cancelled' }, 0);
    }
  }
}

// ── Long replies ─────────────────────────────────────────────────────────────

function replyProps(s: LiveStream, state: ProgressActivityProps['state']): ProgressActivityProps {
  const words = s.text.trim() ? s.text.trim().split(/\s+/).length : 0;
  return {
    kind: 'reply',
    title: state === 'done' ? 'Reply ready' : `${s.modelLabel} is replying`,
    detail: `${s.onDevice ? 'On device' : s.providerLabel} · ${words} words`,
    progress: null,
    startedAt: s.startedAt,
    state,
  };
}

function syncReplies(streams: Record<string, LiveStream | undefined>) {
  const now = Date.now();
  for (const [conversationId, s] of Object.entries(streams)) {
    if (!s) continue;
    const key = `reply:${s.messageId}`;
    if (s.done) {
      if (activities.has(key)) finish(key, replyProps(s, 'done'), 2 * 60_000);
      continue;
    }
    if (activities.has(key) || (enabled() && now - s.startedAt >= REPLY_ACTIVITY_AFTER_MS)) {
      push(key, replyProps(s, 'running'), url(`chat/${conversationId}`));
    }
  }
  // Streams that vanished without a "done" (error, stop): close quietly.
  const live = new Set(Object.values(streams).flatMap((s) => (s ? [`reply:${s.messageId}`] : [])));
  for (const key of [...activities.keys()].filter((k) => k.startsWith('reply:') && !live.has(k))) {
    finish(key, { ...activities.get(key)!.props, state: 'done', title: 'Reply finished' }, 0);
  }
}

// ── Home Screen widget ───────────────────────────────────────────────────────

let widgetTimer: ReturnType<typeof setTimeout> | null = null;

export function refreshQuickAskWidget(): void {
  if (Platform.OS !== 'ios') return;
  if (widgetTimer) clearTimeout(widgetTimer);
  widgetTimer = setTimeout(() => {
    widgetTimer = null;
    void (async () => {
      const widget = quickAskWidget;
      if (!widget) return;
      const recent = (await (await getRepo()).listConversations()).find((c) => c.messageCount > 0);
      const activeId = useLocalModels.getState().activeModelId;
      // The widget shows without Face ID, so with App Lock on no chat content appears on it.
      const locked = useSettings.getState().appLock;
      widget.updateSnapshot({
        pro: isProActive(),
        newChatUrl: url('new'),
        paywallUrl: url('paywall'),
        recentTitle: recent ? (locked ? 'Your latest chat' : recent.title) : '',
        recentUrl: recent ? url(`chat/${recent.id}`) : '',
        recentWhere: recent && !locked ? (recent.models[0] ?? '') : '',
        deviceModel: activeId && useLocalModels.getState().installed[activeId] ? (getLocalModel(activeId)?.name ?? '') : '',
      });
    })().catch(() => undefined);
  }, 1500);
}

let started = false;

/** Keeps the Live Activity and the widget in step with app state. Call once after bootstrap. */
export function startWidgetSync(): void {
  if (started || Platform.OS !== 'ios') return;
  started = true;
  // Activities outlive the process. Any still showing are from before a kill or crash: a reply
  // can't continue across a restart, and a resumed download starts a fresh one, so end them all.
  try {
    for (const stale of progressActivity?.getInstances() ?? []) void stale.end('immediate').catch(() => undefined);
  } catch {
    // Live Activities unsupported or turned off in iOS Settings.
  }
  useLocalModels.subscribe((s, prev) => {
    if (s.downloads !== prev.downloads || s.installed !== prev.installed) syncDownloads(s.downloads, s.installed);
    if (s.activeModelId !== prev.activeModelId || s.installed !== prev.installed) refreshQuickAskWidget();
  });
  useRuntime.subscribe((s, prev) => {
    if (s.streams !== prev.streams) syncReplies(s.streams);
    if (s.listRevision !== prev.listRevision) refreshQuickAskWidget();
  });
  useEntitlements.subscribe((s, prev) => {
    if (s.isPro !== prev.isPro) refreshQuickAskWidget();
  });
  useSettings.subscribe((s, prev) => {
    if (s.appLock !== prev.appLock) refreshQuickAskWidget();
  });
  // Replies cross the 8 s threshold without a store change; check once a second while any stream is live.
  setInterval(() => {
    const { streams } = useRuntime.getState();
    if (Object.values(streams).some((s) => s && !s.done)) syncReplies(streams);
  }, 1000);
  refreshQuickAskWidget();
}
