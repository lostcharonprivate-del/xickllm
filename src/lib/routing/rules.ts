/**
 * Local ⇄ cloud routing. Pure: given the situation, decide where a turn runs and say why.
 * The reason string is shown on the turn so routing is never a black box.
 */

export type Priority = 'privacy' | 'quality' | 'cost';
export type Target = 'local' | 'cloud';

export type RoutingRule =
  | { id: string; type: 'offline-local'; enabled: boolean }
  | { id: string; type: 'sensitive-local'; enabled: boolean }
  | { id: string; type: 'short-prompt-local'; enabled: boolean; maxTokens: number }
  | { id: string; type: 'long-context-cloud'; enabled: boolean }
  | { id: string; type: 'ask-before-cloud'; enabled: boolean };

export const DEFAULT_RULES: RoutingRule[] = [
  { id: 'offline', type: 'offline-local', enabled: true },
  { id: 'sensitive', type: 'sensitive-local', enabled: true },
  { id: 'short', type: 'short-prompt-local', enabled: false, maxTokens: 200 },
  { id: 'long', type: 'long-context-cloud', enabled: false },
  { id: 'ask', type: 'ask-before-cloud', enabled: false },
];

export const RULE_COPY: Record<RoutingRule['type'], { title: string; detail: string }> = {
  'offline-local': { title: 'Use on-device when offline', detail: 'No connection? The on-device model answers instead of failing.' },
  'sensitive-local': {
    title: 'Keep sensitive messages on device',
    detail: 'Messages containing an email address, phone number, card number or ID number never go to the cloud.',
  },
  'short-prompt-local': {
    title: 'Use on-device for short prompts',
    detail: 'Quick questions under the token limit run locally and cost nothing.',
  },
  'long-context-cloud': {
    title: 'Use cloud when the chat outgrows the device',
    detail: 'Instead of leaving earlier messages out, send long conversations to the cloud model.',
  },
  'ask-before-cloud': { title: 'Always ask before using cloud', detail: 'Confirm each time a message is about to leave this device.' },
};

export interface RouteInput {
  /** Auto routing only applies when the composer is on "Auto". */
  priority: Priority;
  rules: RoutingRule[];
  /** Rules beyond the built-in offline fallback require Pro. */
  rulesEnabled: boolean;
  online: boolean;
  localAvailable: boolean;
  cloudAvailable: boolean;
  promptText: string;
  promptTokens: number;
  /** Whole conversation incl. the new prompt vs. the local context window. */
  conversationTokens: number;
  localContextTokens: number;
}

/** Why nothing can answer, and where to fix it. The chat offers a way to Models with these. */
export const NO_MODEL_REASONS = {
  offline: 'You’re offline and no on-device model is installed. Reconnect, or download a model in Models to chat offline.',
  notSetUp: 'No on-device model is installed and no cloud provider is set up. Download a model or add a provider in Models.',
  sensitive: 'This conversation contains personal details, so it stays on device, but no on-device model is installed. Download one in Models.',
} as const;

export interface RouteDecision {
  target: Target | 'none';
  reason: string;
  /** Ask the user before this turn leaves the device. */
  confirmCloud: boolean;
}

const SENSITIVE: RegExp[] = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i, // email
  /(?:^|[^\d+])(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/, // phone (NANP), not inside longer numbers
  /(?:^|[^\d])\+\d{1,3}[\s.-]?\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}(?!\d)/, // international phone
  /\b\d{3}-\d{2}-\d{4}\b/, // US SSN
  /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/, // IBAN
];

/** Luhn-valid 13–19 digit numbers (payment cards), with optional spaces/dashes. */
function containsCardNumber(text: string): boolean {
  const candidates = text.match(/\b(?:\d[ -]?){13,19}\b/g) ?? [];
  return candidates.some((c) => {
    const digits = c.replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) return false;
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let d = Number(digits[digits.length - 1 - i]);
      if (i % 2 === 1) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
    }
    return sum % 10 === 0;
  });
}

export function looksSensitive(text: string): boolean {
  return SENSITIVE.some((r) => r.test(text)) || containsCardNumber(text);
}

function rule<T extends RoutingRule['type']>(rules: RoutingRule[], type: T) {
  const r = rules.find((x) => x.type === type);
  return r?.enabled ? (r as Extract<RoutingRule, { type: T }>) : undefined;
}

export function decideRoute(input: RouteInput): RouteDecision {
  const cloudUsable = input.cloudAvailable && input.online;
  const rules = input.rulesEnabled ? input.rules : input.rules.filter((r) => r.type === 'offline-local');
  const ask = !!rule(rules, 'ask-before-cloud');
  const nothing: RouteDecision = {
    target: 'none',
    reason: input.online ? NO_MODEL_REASONS.notSetUp : NO_MODEL_REASONS.offline,
    confirmCloud: false,
  };

  const local = (reason: string): RouteDecision =>
    input.localAvailable
      ? { target: 'local', reason, confirmCloud: false }
      : cloudUsable
        ? { target: 'cloud', reason: `${reason}, but no on-device model is installed`, confirmCloud: true }
        : nothing;
  const cloud = (reason: string): RouteDecision => {
    if (cloudUsable) return { target: 'cloud', reason, confirmCloud: ask };
    if (input.localAvailable) {
      return {
        target: 'local',
        reason: !input.online ? 'Offline, so this runs on device' : 'No cloud provider is set up, so this runs on device',
        confirmCloud: false,
      };
    }
    return nothing;
  };

  // Hard constraints first.
  if (!input.online && rule(rules, 'offline-local')) return local('Offline, so this runs on device');
  if (rule(rules, 'sensitive-local') && looksSensitive(input.promptText)) {
    return input.localAvailable
      ? { target: 'local', reason: 'Contains personal details, so it stays on device', confirmCloud: false }
      : { target: 'none', reason: NO_MODEL_REASONS.sensitive, confirmCloud: false };
  }

  const exceedsLocal = input.conversationTokens > input.localContextTokens * 0.9;
  if (rule(rules, 'long-context-cloud') && exceedsLocal && cloudUsable) {
    return cloud('The conversation is longer than the on-device context');
  }
  const short = rule(rules, 'short-prompt-local');
  if (short && input.promptTokens <= short.maxTokens && !exceedsLocal) {
    return local(`Short prompt (≤ ${short.maxTokens} tokens), so it runs on device`);
  }

  switch (input.priority) {
    case 'privacy':
      return local('Privacy first: on device');
    case 'cost':
      return local('Lowest cost: on device');
    case 'quality':
    default:
      return cloud('Best quality: cloud model');
  }
}
