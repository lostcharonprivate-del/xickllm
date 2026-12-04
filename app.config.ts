import type { ConfigContext, ExpoConfig } from 'expo/config';

import BRAND from './brand.json';

// EAS sets EAS_BUILD_PROFILE; llama.rn's plugin only adds the memory entitlements for the
// profiles listed below, so list all of them — local models need the headroom in dev builds too.
const LLAMA_ENTITLEMENT_PROFILES = ['development', 'preview', 'production'];

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: process.env.APP_NAME ?? BRAND.appName,
  slug: BRAND.slug,
  scheme: BRAND.scheme,
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: process.env.IOS_BUNDLE_ID ?? BRAND.iosBundleId,
    supportsTablet: true,
    // Family Sharing for the one-time Pro unlock is configured on the product in App Store Connect.
    infoPlist: {
      NSLocalNetworkUsageDescription:
        'Connect to Ollama or LM Studio running on a computer on your local network.',
      // Plain-HTTP is allowed only for local-network hosts (Ollama/LM Studio on a Mac).
      // All cloud providers are HTTPS.
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      ITSAppUsesNonExemptEncryption: false,
    },
    entitlements: {
      // llama.rn adds these for the listed EAS profiles; declared here too so local
      // `expo run:ios` builds get them as well.
      'com.apple.developer.kernel.increased-memory-limit': true,
      'com.apple.developer.kernel.extended-virtual-addressing': true,
    },
  },
  android: {
    package: process.env.ANDROID_PACKAGE ?? BRAND.androidPackage,
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  web: {
    favicon: './assets/favicon.png',
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    [
      'expo-local-authentication',
      { faceIDPermission: 'Face ID protects your API keys. Keys are stored only in this device’s Keychain.' },
    ],
    'expo-sqlite',
    'expo-background-task',
    // Share Extension: text and links from any app open <scheme>://expo-sharing (src/app/expo-sharing.tsx).
    [
      'expo-sharing',
      {
        ios: {
          enabled: true,
          activationRule: { supportsText: true, supportsWebUrlWithMaxCount: 1, supportsWebPageWithMaxCount: 1 },
        },
        android: { enabled: true, singleShareMimeTypes: ['text/plain'] },
      },
    ],
    // Show the app's name (not "expo-sharing-extension") in the iOS share sheet.
    './plugins/withShareExtensionDisplayName',
    'expo-status-bar',
    // Wordmark typeface: Anton (condensed, heavy; SIL OFL). Embedded at build time so the brand
    // renders on the very first frame. Both platforms refer to it as fontFamily 'Anton'.
    [
      'expo-font',
      {
        ios: { fonts: ['node_modules/@expo-google-fonts/anton/400Regular/Anton_400Regular.ttf'] },
        android: {
          fonts: [
            {
              fontFamily: 'Anton',
              fontDefinitions: [{ path: 'node_modules/@expo-google-fonts/anton/400Regular/Anton_400Regular.ttf', weight: 400 }],
            },
          ],
        },
      },
    ],
    // Siri / Shortcuts / Spotlight. Swift intents live in app-intents/ (compiled into the app target).
    'expo-app-intents',
    // Home Screen widget + Live Activity. Layouts are TSX in src/widgets/ ('widget' directive).
    [
      'expo-widgets',
      {
        widgets: [
          {
            name: 'QuickAsk',
            displayName: 'Quick chat',
            description: 'Start a new chat or pick up the last one.',
            ios: {
              supportedFamilies: ['systemSmall', 'systemMedium'],
              initialLayout: 'src/widgets/QuickAskWidget.tsx',
            },
          },
        ],
      },
    ],
    // LAN endpoints (Ollama / LM Studio on a Mac) are plain HTTP on Android too.
    ['expo-build-properties', { android: { usesCleartextTraffic: true } }],
    [
      'llama.rn',
      {
        enableEntitlements: true,
        entitlementsProfile: LLAMA_ENTITLEMENT_PROFILES,
        forceCxx20: true,
        enableOpenCLAndHexagon: true,
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    inlineModules: { watchedDirectories: ['app-intents'] },
  },
  // RevenueCat keys: read at runtime from EXPO_PUBLIC_REVENUECAT_* (see src/lib/purchases/revenuecat.ts).
});
