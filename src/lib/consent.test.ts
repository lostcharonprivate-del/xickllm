import { describe, expect, it } from 'vitest';

import { consentCopy, isPrivateNetworkHost, needsConsent } from './consent';
import { canAddEndpoint, usableEndpoints } from './purchases/gates';
import type { EndpointConfig } from './providers/types';

const openai: EndpointConfig = { instanceId: 'a', kind: 'openai', displayName: 'OpenAI', baseUrl: 'https://api.openai.com/v1' };
const anthropic: EndpointConfig = { instanceId: 'b', kind: 'anthropic', displayName: 'Anthropic', baseUrl: 'https://api.anthropic.com' };
const lan: EndpointConfig = { instanceId: 'c', kind: 'custom', displayName: 'Ollama on Mac', baseUrl: 'http://192.168.1.20:11434/v1' };
const publicCustom: EndpointConfig = { instanceId: 'd', kind: 'custom', displayName: 'My proxy', baseUrl: 'https://llm.example.com/v1' };

describe('consent', () => {
  it('is required per provider until granted', () => {
    expect(needsConsent(openai, {})).toBe(true);
    expect(needsConsent(openai, { a: { grantedAt: 1, host: 'api.openai.com' } })).toBe(false);
    // Consent for one provider never covers another.
    expect(needsConsent(anthropic, { a: { grantedAt: 1, host: 'api.openai.com' } })).toBe(true);
  });

  it('is asked again when an endpoint is repointed to a different host', () => {
    const moved = { ...publicCustom, baseUrl: 'https://other.example.net/v1' };
    expect(needsConsent(moved, { d: { grantedAt: 1, host: 'llm.example.com' } })).toBe(true);
  });

  it('names the provider and says content leaves the device', () => {
    const copy = consentCopy(anthropic);
    expect(copy.title).toContain('Anthropic');
    expect(copy.body.join(' ')).toMatch(/leave this device and go directly to Anthropic \(api\.anthropic\.com\)/);
    expect(copy.allow).toBe('Allow Anthropic');
  });

  it('uses local-network wording for LAN endpoints', () => {
    expect(consentCopy(lan).body[0]).toContain('192.168.1.20:11434 on your local network');
  });
});

describe('isPrivateNetworkHost', () => {
  it.each(['http://192.168.0.5:1234', 'http://10.0.0.2', 'http://172.20.1.1', 'http://studio.local:11434', 'http://localhost:1234', 'http://[fd12::1]:8080', 'http://100.101.5.6'])(
    '%s is private',
    (u) => expect(isPrivateNetworkHost(u)).toBe(true),
  );
  it.each(['https://api.openai.com', 'http://172.32.0.1', 'https://8.8.8.8', 'not a url'])('%s is not private', (u) =>
    expect(isPrivateNetworkHost(u)).toBe(false),
  );
});

describe('free-tier provider limit', () => {
  it('allows exactly one cloud provider for free; LAN endpoints do not count', () => {
    expect(canAddEndpoint([], openai, false)).toBe(true);
    expect(canAddEndpoint([openai], anthropic, false)).toBe(false);
    expect(canAddEndpoint([openai], lan, false)).toBe(true);
    expect(canAddEndpoint([openai], publicCustom, false)).toBe(false);
    expect(canAddEndpoint([openai], anthropic, true)).toBe(true);
    // Re-saving the existing provider is not "adding a second one".
    expect(canAddEndpoint([openai], { ...openai, displayName: 'Renamed' }, false)).toBe(true);
  });

  it('keeps extra providers configured but unusable after losing Pro', () => {
    expect(usableEndpoints([openai, lan, anthropic], false).map((e) => e.instanceId)).toEqual(['a', 'c']);
    expect(usableEndpoints([openai, lan, anthropic], true)).toHaveLength(3);
  });
});
