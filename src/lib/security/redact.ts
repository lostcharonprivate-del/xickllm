/**
 * Scrubs credentials out of any string before it is displayed, persisted or logged.
 * Providers sometimes echo part of the key back in 401 bodies; upstream proxies sometimes
 * echo headers. Nothing that leaves an adapter as an error message skips this.
 */

// [pattern, replacement]. Capture groups (not lookbehind) keep this portable across JS engines.
const KEY_PATTERNS: [RegExp, string][] = [
  [/sk-ant-[A-Za-z0-9_-]{8,}/g, '[redacted]'], // Anthropic
  [/sk-or-v1-[A-Za-z0-9]{16,}/g, '[redacted]'], // OpenRouter
  [/sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}/g, '[redacted]'], // OpenAI, DeepSeek
  [/AIza[0-9A-Za-z_-]{30,}/g, '[redacted]'], // Google
  [/xai-[A-Za-z0-9]{16,}/g, '[redacted]'], // xAI
  [/gsk_[A-Za-z0-9]{16,}/g, '[redacted]'], // Groq
  [/pplx-[A-Za-z0-9]{16,}/g, '[redacted]'], // Perplexity
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[redacted]'],
  [/([?&](?:key|api_key|apikey)=)[^&\s"']+/gi, '$1[redacted]'],
];

export function redactSecrets(input: string, knownSecrets: readonly (string | null | undefined)[] = []): string {
  let out = input;
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 6) out = out.split(secret).join('[redacted]');
  }
  for (const [pattern, replacement] of KEY_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

/** "sk-proj-…a1B2" — enough for a user to recognise which key is stored, never the key. */
/** Public, non-secret key prefixes (longest first), safe to show next to the last four characters. */
const KNOWN_PREFIXES = ['sk-svcacct-', 'sk-or-v1-', 'sk-proj-', 'sk-ant-', 'pplx-', 'gsk_', 'xai-', 'AIza', 'sk-'];

/**
 * Identifies a saved key without revealing it: a known prefix and the last four characters, only
 * while at least 16 characters stay hidden. Shorter keys (often LAN or proxy tokens) show nothing.
 */
export function maskKey(key: string): string {
  const prefix = KNOWN_PREFIXES.find((p) => key.startsWith(p)) ?? '';
  if (key.length - prefix.length - 4 < 16) return '••••';
  return `${prefix}…${key.slice(-4)}`;
}
