import { describe, expect, it } from 'vitest';

import { maskKey, redactSecrets } from './redact';

describe('redactSecrets', () => {
  it.each([
    'sk-proj-AbCdEfGhIjKlMnOpQrStUvWx',
    'sk-ant-api03-AbCdEfGhIjKlMnOp',
    'sk-or-v1-0123456789abcdef0123',
    'AIzaSyA1234567890abcdefghijklmnopqrstu',
    'xai-AbCdEfGhIjKlMnOpQrSt',
    'gsk_AbCdEfGhIjKlMnOpQrSt',
    'pplx-AbCdEfGhIjKlMnOpQrSt',
  ])('removes %s', (key) => {
    const out = redactSecrets(`Invalid key: ${key} (check it)`);
    expect(out).not.toContain(key);
    expect(out).toContain('[redacted]');
  });

  it('removes bearer tokens and key query params but keeps the prefix', () => {
    expect(redactSecrets('Authorization: Bearer abc.def-ghi_jkl123')).toBe('Authorization: Bearer [redacted]');
    expect(redactSecrets('GET /v1?alt=sse&key=SECRET123')).toBe('GET /v1?alt=sse&key=[redacted]');
  });

  it('removes known secrets of any shape', () => {
    expect(redactSecrets('ollama token 9f8e7d6c', ['9f8e7d6c'])).toBe('ollama token [redacted]');
  });
});

describe('maskKey', () => {
  it('shows only a known prefix and the last four characters', () => {
    expect(maskKey('sk-proj-AbCdEfGhIjKlMnOpQrSt')).toBe('sk-proj-…QrSt');
    expect(maskKey('sk-ant-api03-AbCdEfGhIjKlMnOp')).toBe('sk-ant-…MnOp');
    expect(maskKey('Zx9aQ7mB2cR5tY8uW1eI3oP6')).toBe('…3oP6'); // no known prefix: last four only
    expect(maskKey('short')).toBe('••••');
  });

  it.each(['abcdefghij', 'abcdefghijklmnop', 'sk-0123456789abcd', 'sk-or-v1-0123456789ab'])(
    'hides short keys entirely: %s',
    (key) => {
      expect(maskKey(key)).toBe('••••');
    },
  );
});
