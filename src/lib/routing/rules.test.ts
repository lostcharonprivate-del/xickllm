import { describe, expect, it } from 'vitest';

import { decideRoute, DEFAULT_RULES, looksSensitive, NO_MODEL_REASONS, type RouteInput, type RoutingRule } from './rules';

const base: RouteInput = {
  priority: 'quality',
  rules: DEFAULT_RULES,
  rulesEnabled: true,
  online: true,
  localAvailable: true,
  cloudAvailable: true,
  promptText: 'Explain photosynthesis',
  promptTokens: 10,
  conversationTokens: 500,
  localContextTokens: 4096,
};

const withRule = (type: RoutingRule['type'], patch: Partial<RoutingRule> = {}) =>
  DEFAULT_RULES.map((r) => (r.type === type ? ({ ...r, enabled: true, ...patch } as RoutingRule) : r));

describe('decideRoute', () => {
  it('follows the onboarding priority by default', () => {
    expect(decideRoute(base).target).toBe('cloud');
    expect(decideRoute({ ...base, priority: 'privacy' }).target).toBe('local');
    expect(decideRoute({ ...base, priority: 'cost' }).target).toBe('local');
  });

  it('uses on-device when offline (free tier included)', () => {
    const d = decideRoute({ ...base, online: false, rulesEnabled: false });
    expect(d).toMatchObject({ target: 'local', confirmCloud: false });
    expect(d.reason).toMatch(/Offline/);
  });

  it('reports nothing available instead of erroring loudly', () => {
    expect(decideRoute({ ...base, online: false, localAvailable: false }).target).toBe('none');
  });

  it('says whether nothing can answer because of being offline or because nothing is set up, and how to fix it', () => {
    for (const priority of ['privacy', 'cost', 'quality'] as const) {
      const offline = decideRoute({ ...base, priority, online: false, localAvailable: false });
      expect(offline).toMatchObject({ target: 'none', reason: NO_MODEL_REASONS.offline });
      const notSetUp = decideRoute({ ...base, priority, localAvailable: false, cloudAvailable: false });
      expect(notSetUp).toMatchObject({ target: 'none', reason: NO_MODEL_REASONS.notSetUp });
    }
    expect(NO_MODEL_REASONS.offline).toMatch(/offline/);
    expect(NO_MODEL_REASONS.notSetUp).not.toMatch(/offline|unavailable/);
    expect(NO_MODEL_REASONS.notSetUp).toMatch(/in Models/);
    const sensitive = decideRoute({ ...base, promptText: 'mail jane@example.com', localAvailable: false });
    expect(sensitive).toMatchObject({ target: 'none', reason: NO_MODEL_REASONS.sensitive });
    expect(NO_MODEL_REASONS.sensitive).toMatch(/in Models/);
  });

  it('keeps sensitive prompts on device, and refuses rather than leaking when there is no local model', () => {
    const text = 'My card is 4242 4242 4242 4242, is that safe?';
    expect(decideRoute({ ...base, promptText: text }).target).toBe('local');
    expect(decideRoute({ ...base, promptText: text, localAvailable: false }).target).toBe('none');
  });

  it('keeps a conversation on device when an earlier message, not the new prompt, contains personal details', () => {
    // The engine passes history + prompt as promptText because the whole conversation is what the cloud receives.
    const text = 'My email is jane@example.com\nWrite a short poem about autumn.';
    expect(decideRoute({ ...base, promptText: text }).target).toBe('local');
    expect(decideRoute({ ...base, promptText: text, localAvailable: false }).target).toBe('none');
  });

  it('ignores Pro rules on the free tier, except the offline fallback', () => {
    const rules = withRule('short-prompt-local', { maxTokens: 50 } as Partial<RoutingRule>);
    expect(decideRoute({ ...base, rules }).target).toBe('local');
    expect(decideRoute({ ...base, rules, rulesEnabled: false }).target).toBe('cloud');
  });

  it('routes short prompts locally only while the conversation fits the local context', () => {
    const rules = withRule('short-prompt-local', { maxTokens: 50 } as Partial<RoutingRule>);
    expect(decideRoute({ ...base, rules, priority: 'quality', conversationTokens: 5000 }).target).toBe('cloud');
  });

  it('sends long conversations to cloud instead of truncating when the rule is on', () => {
    const rules = withRule('long-context-cloud');
    const d = decideRoute({ ...base, rules, priority: 'privacy', conversationTokens: 4000 });
    expect(d.target).toBe('cloud');
  });

  it('asks before cloud when the rule is on, and when falling back from local to cloud', () => {
    expect(decideRoute({ ...base, rules: withRule('ask-before-cloud') }).confirmCloud).toBe(true);
    expect(decideRoute({ ...base, priority: 'privacy', localAvailable: false })).toMatchObject({ target: 'cloud', confirmCloud: true });
  });

  it('falls back to local when cloud is preferred but not set up', () => {
    expect(decideRoute({ ...base, cloudAvailable: false }).target).toBe('local');
  });
});

describe('looksSensitive', () => {
  it.each([
    'email me at jane.doe@example.com',
    'call (415) 555-2671',
    'my SSN is 123-45-6789',
    'card 4111-1111-1111-1111',
    'IBAN GB82WEST12345698765432',
  ])('flags %s', (t) => expect(looksSensitive(t)).toBe(true));

  it.each(['the year 2026 had 365 days', 'order #1234567890123 shipped', 'what is 2+2?'])('does not flag %s', (t) =>
    expect(looksSensitive(t)).toBe(false),
  );
});
