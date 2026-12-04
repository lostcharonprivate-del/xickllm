// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'ios/*', 'android/*', 'coverage/*', '.expo/*'],
  },
  {
    // Tests run in Node, where env vars aren't inlined by Metro.
    files: ['tests/**/*.ts'],
    rules: { 'expo/no-dynamic-env-var': 'off' },
  },
]);
