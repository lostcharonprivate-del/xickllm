import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Live per-provider compatibility suite (§8). Hits real APIs with keys from env vars;
// providers without a key are skipped. Run: `npm run test:providers`.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['tests/live/**/*.test.ts'],
    testTimeout: 90_000,
  },
});
