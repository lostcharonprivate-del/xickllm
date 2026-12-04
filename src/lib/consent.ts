import { APP_NAME } from '@/config/brand';
import type { EndpointConfig } from '@/lib/providers/types';

/**
 * Guideline 5.1.2(i): before the first request to a given provider, name it and say that the
 * message content will leave the device and go to it. Consent is stored per endpoint and bound
 * to its host — pointing a custom endpoint at a different server asks again.
 */
export interface ConsentRecord {
  grantedAt: number;
  host: string;
}

export function endpointHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).host.toLowerCase();
  } catch {
    return baseUrl.toLowerCase();
  }
}

export function needsConsent(endpoint: EndpointConfig, consents: Record<string, ConsentRecord | undefined>): boolean {
  const record = consents[endpoint.instanceId];
  return !record || record.host !== endpointHost(endpoint.baseUrl);
}

/** RFC 1918 / link-local / loopback / mDNS `.local` / unique-local IPv6. */
export function isPrivateNetworkHost(baseUrl: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.lan') || hostname.endsWith('.home.arpa')) {
    return true;
  }
  const v4 = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return hostname === '::1' || /^f[cd][0-9a-f]{2}:/.test(hostname) || /^fe80:/.test(hostname);
}

export interface ConsentCopy {
  title: string;
  body: string[];
  allow: string;
  deny: string;
}

export function consentCopy(endpoint: EndpointConfig): ConsentCopy {
  const host = endpointHost(endpoint.baseUrl);
  if (endpoint.kind === 'custom' && isPrivateNetworkHost(endpoint.baseUrl)) {
    return {
      title: `Send messages to ${endpoint.displayName}?`,
      body: [
        `Messages you send with this endpoint will leave this device and go to ${host} on your local network.`,
        `${APP_NAME} doesn’t route them through any server of its own.`,
      ],
      allow: 'Allow',
      deny: 'Not now',
    };
  }
  return {
    title: `Send messages to ${endpoint.displayName}?`,
    body: [
      `When you use ${endpoint.displayName}, the messages in that conversation, including earlier ones sent as context, leave this device and go directly to ${endpoint.displayName} (${host}) using your API key.`,
      `${endpoint.displayName}’s own privacy policy and data-retention terms apply to what it receives.`,
      `${APP_NAME} has no servers in this path. It never sees, stores or relays your messages or your key.`,
      'On-device models are unaffected: they never send anything.',
    ],
    allow: `Allow ${endpoint.displayName}`,
    deny: 'Not now',
  };
}
