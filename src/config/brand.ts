import brand from '../../brand.json';

/**
 * Product identity. Everything user-visible reads the name from here; `brand.json` is shared
 * with app.config.ts.
 *
 * These are placeholders until the final name and bundle identifier are chosen.
 * Rule (App Store Guideline 4.1(c)): never use an AI provider's brand
 * (Claude, GPT, Gemini, Grok, …) in the app name or icon.
 */
export const BRAND = brand;

export const APP_NAME: string = BRAND.appName;
