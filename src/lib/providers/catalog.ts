import type { ProviderKind, RemoteModel } from './types';

export interface ProviderInfo {
  kind: ProviderKind;
  displayName: string;
  defaultBaseUrl: string;
  requiresApiKey: boolean;
  /** Shown as the key field placeholder, e.g. "sk-…". */
  keyHint: string;
  getKeyUrl?: string;
  privacyUrl?: string;
  /**
   * Starting suggestion only. The live model list (fetched when the key is added and on
   * refresh) is the source of truth, so a provider renaming models doesn't need an app update.
   */
  suggestedModel: string;
  /** For providers without a list endpoint. */
  staticModels?: RemoteModel[];
}

export const PROVIDERS: Record<ProviderKind, ProviderInfo> = {
  openai: {
    kind: 'openai',
    displayName: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    requiresApiKey: true,
    keyHint: 'sk-…',
    getKeyUrl: 'https://platform.openai.com/api-keys',
    privacyUrl: 'https://openai.com/policies/privacy-policy',
    suggestedModel: 'gpt-6-sol',
  },
  anthropic: {
    kind: 'anthropic',
    displayName: 'Anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    requiresApiKey: true,
    keyHint: 'sk-ant-…',
    getKeyUrl: 'https://platform.claude.com/settings/keys',
    privacyUrl: 'https://www.anthropic.com/legal/privacy',
    suggestedModel: 'claude-opus-5',
  },
  google: {
    kind: 'google',
    displayName: 'Google Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    requiresApiKey: true,
    keyHint: 'AIza…',
    getKeyUrl: 'https://aistudio.google.com/apikey',
    privacyUrl: 'https://ai.google.dev/gemini-api/terms',
    suggestedModel: 'gemini-3.8-flash',
  },
  xai: {
    kind: 'xai',
    displayName: 'xAI',
    defaultBaseUrl: 'https://api.x.ai/v1',
    requiresApiKey: true,
    keyHint: 'xai-…',
    getKeyUrl: 'https://console.x.ai',
    privacyUrl: 'https://x.ai/legal/privacy-policy',
    suggestedModel: 'grok-4.7',
  },
  mistral: {
    kind: 'mistral',
    displayName: 'Mistral',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    requiresApiKey: true,
    keyHint: 'API key',
    getKeyUrl: 'https://console.mistral.ai/api-keys',
    privacyUrl: 'https://mistral.ai/terms#privacy-policy',
    suggestedModel: 'mistral-medium-latest',
  },
  deepseek: {
    kind: 'deepseek',
    displayName: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com',
    requiresApiKey: true,
    keyHint: 'sk-…',
    getKeyUrl: 'https://platform.deepseek.com/api_keys',
    privacyUrl: 'https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html',
    suggestedModel: 'deepseek-chat',
  },
  groq: {
    kind: 'groq',
    displayName: 'Groq',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    requiresApiKey: true,
    keyHint: 'gsk_…',
    getKeyUrl: 'https://console.groq.com/keys',
    privacyUrl: 'https://groq.com/privacy-policy',
    suggestedModel: 'openai/gpt-oss-120b',
  },
  perplexity: {
    kind: 'perplexity',
    displayName: 'Perplexity',
    defaultBaseUrl: 'https://api.perplexity.ai',
    requiresApiKey: true,
    keyHint: 'pplx-…',
    getKeyUrl: 'https://www.perplexity.ai/settings/api',
    privacyUrl: 'https://www.perplexity.ai/privacy',
    suggestedModel: 'sonar',
    staticModels: [
      { id: 'sonar', label: 'Sonar' },
      { id: 'sonar-pro', label: 'Sonar Pro' },
      { id: 'sonar-reasoning-pro', label: 'Sonar Reasoning Pro' },
      { id: 'sonar-deep-research', label: 'Sonar Deep Research' },
    ],
  },
  openrouter: {
    kind: 'openrouter',
    displayName: 'OpenRouter',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    requiresApiKey: true,
    keyHint: 'sk-or-v1-…',
    getKeyUrl: 'https://openrouter.ai/keys',
    privacyUrl: 'https://openrouter.ai/privacy',
    suggestedModel: 'openrouter/auto',
  },
  custom: {
    kind: 'custom',
    displayName: 'Custom endpoint',
    defaultBaseUrl: 'http://192.168.1.10:11434/v1',
    requiresApiKey: false,
    keyHint: 'Optional',
    suggestedModel: '',
  },
};

export const CLOUD_PROVIDER_ORDER: Exclude<ProviderKind, 'custom'>[] = [
  'openai',
  'anthropic',
  'google',
  'xai',
  'mistral',
  'deepseek',
  'groq',
  'perplexity',
  'openrouter',
];

/** Presets for the LAN bridge (Phase 3). Both speak the OpenAI chat-completions dialect. */
export const LAN_PRESETS = [
  { id: 'ollama', label: 'Ollama', port: 11434, path: '/v1' },
  { id: 'lmstudio', label: 'LM Studio', port: 1234, path: '/v1' },
] as const;
