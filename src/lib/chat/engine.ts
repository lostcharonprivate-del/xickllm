import { AppState } from 'react-native';

import { needsConsent } from '@/lib/consent';
import { getRepo } from '@/lib/db/client';
import { getLocalModel } from '@/lib/local/catalog';
import { DEFAULT_CONTEXT_TOKENS } from '@/lib/local/deviceTier';
import { localEngine } from '@/lib/local/llamaEngine';
import { runHarness } from '@/lib/providers/harness';
import { isConfigured, isLanEndpoint, modelLabel, priceFor, providerFor } from '@/lib/providers/instances';
import { usableEndpoints } from '@/lib/purchases/gates';
import { isProActive } from '@/lib/purchases/revenuecat';
import { decideRoute } from '@/lib/routing/rules';
import { computeCostUSD } from '@/lib/usage/pricing';
import { useCompat } from '@/stores/entitlements';
import { useEndpoints, type EndpointEntry } from '@/stores/endpoints';
import { useLocalModels } from '@/stores/localModels';
import { requestCloudConfirm, requestConsent, useRuntime } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';

import { estimateTokens } from './tokens';
import { TurnRunner, type ResolveResult, type TurnEvent, type TurnTarget } from './turnRunner';
import type { ComposerSelection } from './types';

export const BACKGROUND_STOP_REASON =
  'Paused when the app went to the background: iOS doesn’t allow on-device generation there. Tap Retry to run it again.';

/** Endpoints the user can send to right now (configured, within the plan, reachable). */
export function availableEndpoints(): EndpointEntry[] {
  const { endpoints } = useEndpoints.getState();
  const { online, connected } = useRuntime.getState();
  // The free plan's one cloud slot is decided over every endpoint, as the model picker does, so
  // removing a key can't hand the slot to a different provider than the one shown as usable.
  return (usableEndpoints(endpoints, isProActive()) as EndpointEntry[]).filter(
    (e) => isConfigured(e) && (isLanEndpoint(e) ? connected : online),
  );
}

export function localContextTokens(): number {
  return useSettings.getState().localContextTokens ?? DEFAULT_CONTEXT_TOKENS[useLocalModels.getState().tier];
}

function localTarget(modelId: string, routeReason: string): TurnTarget | null {
  const model = getLocalModel(modelId);
  const installed = useLocalModels.getState().installed[modelId];
  if (!model || !installed) return null;
  const contextTokens = localContextTokens();
  const load = { modelId, uri: installed.uri, contextTokens };
  return {
    target: 'local',
    providerKind: 'local',
    endpointId: null,
    providerLabel: 'On device',
    model: modelId,
    modelLabel: model.name,
    routeReason,
    price: { input: 0, output: 0 },
    stream: localEngine.stream({ ...load, thinking: useSettings.getState().localThinking && model.canThink }),
    local: {
      contextTokens,
      reserveForOutput: Math.min(1024, Math.floor(contextTokens / 4)),
      countTokens: (text) => localEngine.countTokens(load, text),
    },
  };
}

function cloudTarget(e: EndpointEntry, model: string, routeReason: string): TurnTarget {
  const provider = providerFor(e);
  return {
    target: isLanEndpoint(e) ? 'local' : 'cloud',
    providerKind: e.kind,
    endpointId: e.instanceId,
    providerLabel: e.displayName,
    model,
    modelLabel: modelLabel(e, model),
    routeReason,
    price: priceFor(e, model, useEndpoints.getState().priceOverrides),
    stream: (r) => provider.streamCompletion(r),
  };
}

// One consent sheet per endpoint: turns in other chats that need the same consent share its answer.
const consentInFlight = new Map<string, Promise<boolean>>();

async function ensureConsent(e: EndpointEntry): Promise<boolean> {
  const { consents, grantConsent } = useEndpoints.getState();
  if (!needsConsent(e, consents)) return true;
  let asked = consentInFlight.get(e.instanceId);
  if (!asked) {
    asked = requestConsent(e).finally(() => consentInFlight.delete(e.instanceId));
    consentInFlight.set(e.instanceId, asked);
  }
  const ok = await asked;
  if (ok) grantConsent(e);
  return ok;
}

/** Consent (first use per provider) and, when a routing rule asks for it, per-message confirmation. */
async function clearCloud(e: EndpointEntry, target: TurnTarget, confirm: boolean): Promise<ResolveResult> {
  if (!(await ensureConsent(e))) return { ok: false, reason: 'declined', message: `Not sent. ${e.displayName} wasn’t allowed.` };
  if (confirm && !isLanEndpoint(e)) {
    const ok = await requestCloudConfirm(e.displayName, target.modelLabel, target.routeReason);
    if (!ok) return { ok: false, reason: 'declined', message: 'Not sent.' };
  }
  return { ok: true, target };
}

function pickAutoCloud(): EndpointEntry | undefined {
  const all = availableEndpoints().filter((e) => !isLanEndpoint(e));
  const preferred = useSettings.getState().autoCloudEndpointId;
  return all.find((e) => e.instanceId === preferred) ?? all[0];
}

async function resolveTarget(ctx: {
  conversation: { selection: ComposerSelection | null };
  text: string;
  history: { content: string }[];
}): Promise<ResolveResult> {
  const settings = useSettings.getState();
  const selection = ctx.conversation.selection ?? settings.defaultSelection;
  const { online } = useRuntime.getState();
  const { activeModelId } = useLocalModels.getState();

  if (selection.mode === 'local') {
    const t = localTarget(selection.modelId, 'You picked on-device');
    return t ? { ok: true, target: t } : { ok: false, reason: 'unavailable', message: 'That on-device model isn’t installed.' };
  }

  if (selection.mode === 'cloud') {
    const e = availableEndpoints().find((x) => x.instanceId === selection.endpointId);
    if (!e) {
      const configured = useEndpoints.getState().endpoints.find((x) => x.instanceId === selection.endpointId);
      const message = !configured
        ? 'That provider was removed. Pick another model.'
        : !isLanEndpoint(configured) && !online
          ? `You’re offline, so ${configured.displayName} can’t be reached. Switch to On-device or Auto.`
          : `${configured.displayName} isn’t available on your current plan or network.`;
      return { ok: false, reason: 'unavailable', message };
    }
    const target = cloudTarget(e, selection.model, 'You picked this model');
    return clearCloud(e, target, false);
  }

  // Auto: routing rules decide.
  const cloud = pickAutoCloud();
  const promptTokens = estimateTokens(ctx.text);
  const decision = decideRoute({
    priority: settings.priority,
    rules: settings.rules,
    rulesEnabled: isProActive(),
    online,
    localAvailable: !!activeModelId && !!useLocalModels.getState().installed[activeModelId],
    cloudAvailable: !!cloud,
    // The whole request (history + prompt) leaves the device, so the sensitive-local rule must see all of it.
    promptText: [...ctx.history.map((m) => m.content), ctx.text].join('\n'),
    promptTokens,
    conversationTokens: promptTokens + ctx.history.reduce((n, m) => n + estimateTokens(m.content), 0),
    localContextTokens: localContextTokens(),
  });
  if (decision.target === 'none') return { ok: false, reason: 'unavailable', message: decision.reason };
  if (decision.target === 'local') {
    const t = localTarget(activeModelId!, decision.reason);
    return t ? { ok: true, target: t } : { ok: false, reason: 'unavailable', message: 'The on-device model isn’t installed.' };
  }
  const target = cloudTarget(cloud!, cloud!.model, decision.reason);
  return clearCloud(cloud!, target, decision.confirmCloud);
}

// Coalesce per-token deltas and throughput readings into at most one store update per frame.
let pendingDeltas = new Map<string, { messageId: string; text: string; reasoning: string }>();
let pendingThroughput = new Map<string, { tokensPerSecond: number; throttled: boolean }>();
let frameScheduled = false;
function flushDeltas() {
  frameScheduled = false;
  const batch = pendingDeltas;
  const speeds = pendingThroughput;
  pendingDeltas = new Map();
  pendingThroughput = new Map();
  const rt = useRuntime.getState();
  for (const conv of new Set([...batch.keys(), ...speeds.keys()])) {
    const d = batch.get(conv);
    const live = rt.streams[conv];
    if (!live || live.done || (d && live.messageId !== d.messageId)) continue;
    rt.patchStream(conv, { ...(d ? { text: d.text, reasoning: d.reasoning } : {}), ...speeds.get(conv) });
  }
}
function scheduleFlush() {
  if (frameScheduled) return;
  frameScheduled = true;
  requestAnimationFrame(flushDeltas);
}

function onEvent(e: TurnEvent) {
  const rt = useRuntime.getState();
  switch (e.type) {
    case 'queued':
      rt.set({ pending: { ...rt.pending, [e.conversationId]: e.pending } });
      break;
    case 'started':
      // Every field is set: the previous reply's entry (done, its 1.5 s fade still pending) must not
      // leak into this one, or the Stop button and the background stop would be skipped.
      rt.patchStream(e.conversationId, {
        messageId: e.rows.assistant.id,
        done: false,
        text: '',
        reasoning: '',
        target: e.target.target,
        onDevice: e.target.providerKind === 'local',
        modelLabel: e.target.modelLabel,
        providerLabel: e.target.providerLabel,
        startedAt: Date.now(),
        tokensPerSecond: undefined,
        throttled: false,
      });
      rt.set({ rejected: { ...rt.rejected, [e.conversationId]: undefined } });
      rt.bump(e.conversationId);
      break;
    case 'delta':
      pendingDeltas.set(e.conversationId, { messageId: e.messageId, text: e.text, reasoning: e.reasoning });
      scheduleFlush();
      break;
    case 'throughput':
      pendingThroughput.set(e.conversationId, { tokensPerSecond: e.tokensPerSecond, throttled: e.throttled });
      scheduleFlush();
      break;
    case 'finished': {
      const last = pendingDeltas.get(e.conversationId);
      pendingDeltas.delete(e.conversationId);
      pendingThroughput.delete(e.conversationId);
      if (rt.streams[e.conversationId]?.messageId !== e.messageId) break;
      rt.patchStream(e.conversationId, { done: true, ...(last ? { text: last.text, reasoning: last.reasoning } : {}) });
      rt.bump(e.conversationId);
      setTimeout(() => {
        const s = useRuntime.getState().streams[e.conversationId];
        if (s?.messageId === e.messageId && s.done) useRuntime.getState().patchStream(e.conversationId, null);
      }, 1500);
      break;
    }
    case 'rejected':
      rt.set({ rejected: { ...rt.rejected, [e.conversationId]: { text: e.text, message: e.message, at: Date.now() } } });
      break;
  }
}

let runnerPromise: Promise<TurnRunner> | null = null;

export function getRunner(): Promise<TurnRunner> {
  runnerPromise ??= getRepo().then((repo) => {
    const runner = new TurnRunner({
      repo,
      resolveTarget,
      defaultSystemPrompt: () => useSettings.getState().defaultSystemPrompt,
      generation: () => {
        const s = useSettings.getState();
        return { temperature: s.temperature ?? undefined, maxOutputTokens: s.maxOutputTokens ?? undefined };
      },
      onEvent: (e) => {
        onEvent(e);
        if (e.type === 'started' && e.target.target === 'local' && e.target.providerKind === 'local') {
          useLocalModels.getState().markUsed(e.target.model);
        }
      },
      // A turn queued (or a model that finished loading) after the app left the foreground.
      localUnavailable: () => (AppState.currentState === 'background' ? BACKGROUND_STOP_REASON : null),
    });
    // Metal work is not permitted in the background; stop local generation cleanly and say why.
    AppState.addEventListener('change', (state) => {
      if (state !== 'background') return;
      const streams = useRuntime.getState().streams;
      for (const conv of runner.activeConversations()) {
        if (streams[conv]?.onDevice && !streams[conv]?.done) runner.stop(conv, BACKGROUND_STOP_REASON);
      }
    });
    return runner;
  });
  return runnerPromise;
}

/**
 * For a chat that's being deleted: stops its reply (so a cloud request stops spending and the
 * on-device engine is freed) and drops its queued messages, without any rejection notice.
 */
export async function stopConversation(conversationId: string): Promise<void> {
  (await getRunner()).cancel(conversationId);
}

/**
 * Runs the fixed compatibility conversation (§8) against one endpoint with its selected model.
 * Consent applies — the test sends a fixed prompt to the provider. Spend is logged like any turn.
 */
export async function runCompatibilityCheck(e: EndpointEntry): Promise<void> {
  if (!(await ensureConsent(e))) return;
  const provider = providerFor(e);
  const result = await runHarness((r) => provider.streamCompletion(r), e.model);
  useCompat.getState().record({ ...result, endpointId: e.instanceId, providerLabel: e.displayName, model: e.model, ranAt: Date.now() });
  if (result.usage) {
    const price = priceFor(e, e.model, useEndpoints.getState().priceOverrides);
    const repo = await getRepo();
    await repo.insertUsage({
      conversationId: null,
      messageId: null,
      target: isLanEndpoint(e) ? 'local' : 'cloud',
      providerKind: e.kind,
      providerLabel: e.displayName,
      endpointId: e.instanceId,
      model: e.model,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      cachedInputTokens: result.usage.cachedInputTokens ?? 0,
      costUSD: price ? computeCostUSD(result.usage, price) : 0,
      priced: price !== null,
      estimated: false,
    });
  }
}
