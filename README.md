# XICKLLM

**Every model you own, in one private app: on-device, your own keys, your own Mac.**

An iOS-first (Android-compatible) Expo app that runs GGUF models fully on-device with `llama.rn`, and talks directly to ten cloud providers with the user's own API keys, all through one chat interface. It puts reliability ahead of adding more providers.

> The app is named **XICKLLM** (`brand.json`); its wordmark is set in Anton, a condensed heavy face embedded through the `expo-font` config plugin (`src/components/Wordmark.tsx`). The slug, URL scheme and bundle identifier in `brand.json` are still placeholders. Never use an AI provider's brand in the name or icon (Guideline 4.1(c)).

## Screenshots

<table>
  <tr>
    <td align="center" width="25%"><img src="docs/screenshots/onboarding.jpg" width="200" alt="Onboarding: choose privacy, quality or cost"><br><sub>Pick what matters</sub></td>
    <td align="center" width="25%"><img src="docs/screenshots/on-device-reply.jpg" width="200" alt="A reply generated on the device, with where it ran and why"><br><sub>Every reply says where it ran, and why</sub></td>
    <td align="center" width="25%"><img src="docs/screenshots/personal-details.jpg" width="200" alt="On Auto, a message with a phone number stays on the device"><br><sub>Personal details stay on the device</sub></td>
    <td align="center" width="25%"><img src="docs/screenshots/chats.jpg" width="200" alt="The chats list with a badge for where each chat ran"><br><sub>Chats, badged by where they ran</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/model-detail.jpg" width="200" alt="A local model page with its pinned commit and SHA-256"><br><sub>Pinned, checksum-verified models</sub></td>
    <td align="center"><img src="docs/screenshots/providers.jpg" width="200" alt="Add provider: nine cloud providers"><br><sub>Nine providers, your own keys</sub></td>
    <td align="center"><img src="docs/screenshots/your-computer.jpg" width="200" alt="Connect to Ollama on your Mac"><br><sub>Models on your own Mac</sub></td>
    <td align="center"><img src="docs/screenshots/share-summary.jpg" width="200" alt="A page shared from Safari, summarized on the device"><br><sub>Share a page, summarized on device</sub></td>
  </tr>
</table>

<sub>Captured from a development build on the iPhone 18 Pro simulator (iOS 27). Replies are real output from the on-device LFM2.5 1.2B model.</sub>

---

## Status

| Phase | Scope | State |
|---|---|---|
| 1 — MVP core | Chat UI, local + BYOK streaming, Keychain vault, Face ID, per-provider consent, background-resumable downloads, SQLite history | **Built** |
| 2 — Differentiation | 10 provider adapters, device-aware model catalog, routing rules, cost dashboard, RevenueCat paywall | **Built** |
| 3 — Native depth | LAN bridge to Ollama / LM Studio | **Built** |
| 3 — Native depth | Siri & Shortcuts (App Intents), Home Screen widget, Live Activity, share extension | **Built** (compiles; needs a device pass, see [Next steps](#next-steps)) |
| 4 — Sync & team | E2E-encrypted sync, team plan | Not started |

Not yet run on a physical device. Verified here: strict TypeScript, ESLint, 242 unit/integration tests, `expo-doctor`, `expo prebuild`, a full iOS simulator build, and end-to-end runs on the iOS 27 simulator, including on-device inference (see [Verification](#verification)).

### Decisions taken for the open questions in §12

These were open in the brief. I picked the brief's recommended defaults so work could start. Each one is easy to change:

- **Name and bundle ID:** placeholders in `brand.json`. `app.config.ts` also reads `APP_NAME`, `IOS_BUNDLE_ID` and `ANDROID_PACKAGE` env vars.
- **Android:** the code is cross-platform and the local native module has a Kotlin side, but v1 is designed and verified for iOS.
- **Launch providers:** all ten adapters ship (OpenAI, Anthropic, Google, xAI, Mistral, DeepSeek, Groq, Perplexity, OpenRouter, custom), not only the recommended three. Onboarding features OpenAI, Anthropic and Google.
- **Purchases:** RevenueCat (`react-native-purchases` + `-ui`), as recommended.

### Stack notes

- **Expo SDK 58 / React Native 0.88** are what the brief mandates. As of 2026-09-27 they're published as `next` (SDK `58.0.0-preview.7`, RN `0.88.0-rc.1`); SDK 57 is `latest`. Because RN is a release candidate, npm rejects some third-party peer ranges (`0.86 - 0.88`), so [`.npmrc`](.npmrc) sets `legacy-peer-deps=true`. Remove it when SDK 58 goes stable, then run `npx expo install --fix`.
- **llama.rn 0.13.0-rc.6** (npm `latest`, published 2026-09-26). The last stable release, 0.12.9, **doesn't compile against RN 0.88**: it uses `RCTCxxBridge`, which 0.88 removed. That was confirmed by an iOS build here. 0.13 fixes it and ships llama.cpp as a prebuilt xcframework. Pin to 0.13.0 stable when it's released. New Architecture only. Its llama.cpp supports the `qwen35`, `gemma4` and `lfm2` architectures used by the catalog.
- **`expo-app-intents` 0.4.5 (`next`) and `expo-widgets` 58.0.7 are alpha.** The Swift intents in `app-intents/` compile into the app target through Expo inline modules. Local builds need **CocoaPods ≥ 1.16**, because 1.15 can't read the synchronized folder group that inline modules add to the Xcode project. EAS build images already have a newer version.

---

## Getting started

Development builds only. This app can't run in Expo Go (local inference, IAP, Keychain options and the local native module all need native code).

```bash
npm install
cp .env.example .env.local        # optional: RevenueCat keys
npx expo run:ios --device         # local dev build on a connected iPhone
# or, via EAS:
npx eas-cli@latest build --profile development --platform ios
npm start                         # Metro for the dev client
```

### Run in Xcode (simulator)

1. `npm start`: Metro in watch mode. The script sets `EXPO_UNSTABLE_BONJOUR=1`: the SDK 58 dev launcher finds servers **only** over Bonjour, and Expo CLI doesn't advertise without that flag, so the launcher would otherwise sit on "Searching for development servers…". Don't set `CI=1`, which also turns off file watching and Fast Refresh.
2. Open `ios/XICKLLM.xcworkspace` in Xcode, choose the **XICKLLM** scheme and an iPhone simulator, and press ⌘R. Simulator builds sign to run locally, so no team is needed. (In Xcode 27 the simulator window is `DeviceHub.app`.)
3. In the dev launcher, tap the **XICKLLM** server row.

After changing `app.config.ts` or native dependencies, run `npm run prebuild` and then `pod install` in `ios/` with CocoaPods ≥ 1.16.

On-device inference speed and IAP both need a **physical device**. The simulator runs llama.cpp on the CPU only, and StoreKit purchases don't work there.

| Script | What it does |
|---|---|
| `npm test` | Unit + integration suite (Vitest, Node 22.13+ for `node:sqlite`) |
| `npm run test:providers` | Live compatibility suite against real APIs; set `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, … (missing ones are skipped) |
| `npm run typecheck` | App code, then tests/config with Node types |
| `npm run lint` | ESLint (`eslint-config-expo`) |
| `npm run pricing:refresh` | Regenerate `src/data/pricing.generated.json` from OpenRouter's public price list |
| `npm run prebuild` | Regenerate `ios/` + `android/` (Continuous Native Generation; never edit them by hand) |

Environment (`.env.local`, see `.env.example`): `EXPO_PUBLIC_REVENUECAT_IOS_KEY`, `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY`. Without them the paywall explains Pro, and a dev-only "Simulate Pro" switch appears. Both keys are public SDK keys, not secrets.

---

## Architecture

```
src/
  app/                    Expo Router screens (file-based)
    onboarding/           priority → local model → optional key + consent
    (tabs)/               Chats · Models · Usage · Settings (native tab bar)
    chat/[id]             chat, model picker, streaming, inline cost
    provider/             add, detail (Face ID key reveal/replace, consent, price, compat), LAN bridge
    local-model/[id]      "why this model", device fit, source pin + SHA-256, download/delete
  lib/
    providers/            Provider interface, SSE parser, adapters, compatibility harness
    chat/                 TurnRunner (ordering, context fitting, persistence), engine wiring
    local/                llama.rn engine, chunked downloader, catalog, RAM tiers, eviction
    routing/rules.ts      local ⇄ cloud decisions, with a reason shown on every reply
    usage/                pricing tables, cost math, dashboard aggregation
    db/                   SQLite schema/migrations + repositories (expo-sqlite; node:sqlite in tests)
    security/             Keychain vault, Face ID, secret redaction
    purchases/            RevenueCat + free/Pro gates
  stores/                 Zustand stores persisted to MMKV (never secrets)
  widgets/                Home Screen widget + Live Activity layouts ('widget' directive, @expo/ui SwiftUI)
  lib/widgets/            keeps the widget and Live Activities in step with app state
  app/expo-sharing.tsx    share extension landing: summarize / explain / ask about shared text or links
app-intents/              Swift App Intents (Ask, New Chat) + Siri phrases, compiled into the app target
modules/device-extras/    local Expo module: thermal state + exclude-from-backup (Swift/Kotlin)
tests/                    adapter tests over a real HTTP server, §8 reliability suite, live suite
```

**One contract for every backend.** Cloud adapters, LAN endpoints and the on-device engine all implement `streamCompletion(request): AsyncIterable<NormalizedChatChunk>` ([`src/lib/providers/types.ts`](src/lib/providers/types.ts)). The chat UI never branches on the provider. Eight of the ten providers are one data-driven OpenAI-dialect adapter; Anthropic and Gemini have their own. Streaming uses `expo/fetch` (React Native's built-in fetch can't stream response bodies) and a spec-compliant SSE parser that handles bytes split mid-line, mid-CRLF and mid-UTF-8.

**Local inference.** `llama.rn` with Metal (`n_gpu_layers: 99`), one context at a time behind a mutex. Local generation stops cleanly when the app backgrounds, because iOS forbids GPU work there, and the reply says why. Memory warnings unload the model when it's idle. A throughput monitor turns thermal throttling into a visible "device is warm" note instead of a UI that looks frozen. The increased-memory-limit entitlements are enabled for every EAS profile.

**Downloads** ([`downloader.ts`](src/lib/local/downloader.ts)). Weights download in 256 MB byte-range parts. iOS throttles background `URLSession` transfers hard (measured 0.9 MB/s against 6.5 MB/s on the same connection), so while the app is open a part downloads in a foreground session, and it moves to the background session — same bytes, via resume data — when the app is left, so downloads still continue while suspended. Finished parts are recorded in MMKV, so an app kill or reboot loses at most one part. Pause keeps native resume data. A background task and connectivity changes resume unfinished work. Downloads are Wi-Fi-only by default. Parts are stitched together as they stream (peak disk use is the file size plus one part) and verified with native SHA-256 against the Hugging Face LFS hash. Files are pinned to a commit and excluded from iCloud backup. LRU eviction runs within a user-set storage budget and never evicts the active model.

**Catalog** ([`catalog.ts`](src/lib/local/catalog.ts)): LFM2.5 1.2B · Qwen3.5 2B · Qwen3.5 4B · Gemma 4 E2B · Qwen3.5 9B · Gemma 4 12B QAT. All Apache-2.0 except LFM (LFM Open License), with real sizes and hashes fetched on 2026-09-27. RAM tier comes from a hardware-identifier table, then the marketing name, then OS-reported memory (which disambiguates 8 GB vs 16 GB iPad Pros). Recommendations match the §9 tiers, and a unit test enforces that.

**Native depth (Phase 3).**
- **Siri & Shortcuts:** "Ask XICKLLM" and "New chat in XICKLLM", also available as Shortcuts actions and in Spotlight. JavaScript doesn't run for a background intent, so answering without opening the app happens natively. On iOS 26+ with Apple Intelligence, Apple's on-device Foundation Model answers inside the intent: private, free, no download. The exchange is then saved as a chat the next time the app runs. Otherwise, or when the user turns on "Use my models", the intent continues in the app, and the question goes through the normal `TurnRunner` with routing, consent and cost logging. Handlers are idempotent because delivery is at-least-once. The Ask action also returns the answer as a Shortcuts value.
- **Home Screen widget (Pro):** small and medium sizes, with "New chat" and "Continue <last chat>" deep links.
- **Live Activity:** Lock Screen / Dynamic Island progress for model downloads and for replies that run longer than 8 s, throttled to meaningful changes. It can be turned off in Settings.
- **Share extension:** text or a link shared from any app opens a sheet with Summarize, Key points, Explain simply, Translate, or Ask about it. Shared pages are fetched directly from the device and reduced to readable text (capped at 12,000 characters).

### Architectural rules (enforce in code review)

1. **API keys are written only by [`keyVault.ts`](src/lib/security/keyVault.ts)** to the Keychain with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. They are never stored in MMKV, SQLite, logs, state or request objects. Adapters read the key at request time through `getApiKey()`. iOS's shared HTTP disk cache is switched off at launch (the `device-extras` module), because it would otherwise write provider requests, headers and conversation bodies included, to `Library/Caches`.
2. **No backend.** No cloud call goes through a server we control. Requests go device → provider.
3. **Consent before content.** The first request to any endpoint goes through `needsConsent` / `requestConsent`. Consent is per endpoint and bound to its host. Connection tests only list models, so they send no content.
4. **Errors are redacted** (`redactSecrets`) before anything is displayed or stored.
5. **Nothing executable is downloaded.** Only model weights (data), pinned and hash-verified (Guideline 2.5.2).
6. **Never truncate silently.** Local context overflow is written into the conversation as a visible notice, and the reply records how many messages were left out.

---

## Reliability (§8)

What the tests cover, mapped to the complaints users make about BYOK clients:

| Failure mode | Where it's prevented | Test |
|---|---|---|
| Messages out of order under rapid sends | per-conversation `TurnQueue`; seqs allocated in one transaction; `UNIQUE(conversation_id, seq)` | `tests/reliability.test.ts` (slow reply 1, fast reply 2 → still u₁a₁u₂a₂u₃a₃) |
| Out-of-order stream deltas | adapters stamp `seq`; the runner rejects gaps | reliability + adapter + harness tests |
| Truncated streams shown as complete | adapters require a terminal event | `providers.adapters.test.ts` |
| System prompt lost after restart | stored per conversation in SQLite | reopen-the-file test |
| Local context overflow dropping history silently | `fitContext` + visible event + `droppedCount` | reliability tests |
| Replies stuck "typing" after a crash | `recoverInterrupted()` at launch, with checkpointed partial text | reliability tests |
| Keys leaking via error bodies | `redactSecrets` in `ProviderError` | adapter + redact tests |
| Advertised provider broken | live suite + in-app **Settings › Provider status** (same harness) | `tests/live`, nightly workflow |

- `npm test`: 242 tests. Each adapter runs against a local HTTP server that streams recorded provider responses in random byte-sized slices.
- `.github/workflows/provider-compat.yml` runs the live suite nightly. Add provider keys as secrets on a `provider-tests` environment.
- **New-model rollouts:** model lists are fetched live from each provider, so new IDs appear without an app update. Prices come from `npm run pricing:refresh` (commit the diff). Any model can be priced by hand in the app, and past usage is then re-priced.

---

## Monetization

Free: on-device models plus **one** cloud provider. A LAN computer doesn't count toward that limit. Siri & Shortcuts, the share extension and Live Activities are free too. Pro (one-time, Family Sharing): unlimited providers, routing rules, the cost dashboard and the Home Screen widget. Removing Pro never deletes configuration; extra providers just become unusable. Set up in RevenueCat: entitlement `pro` (non-consumable, Family Sharing on) and later `sync` (subscription), then a paywall on the default offering. The paywall lists only features that exist in the build.

---

## Next steps

1. **Run on a physical device** (§10 step 1): the full onboarding → download → local chat → cloud chat path, with Instruments watching memory while the 4B model loads on an 8 GB phone.
2. **Phase 3 device pass:** say "Ask XICKLLM" to Siri on an Apple Intelligence iPhone (background answer) and on a non-AI iPhone (continue in app); add the widget; share a web page from Safari; watch a download's Live Activity with the phone locked. App Group and Live Activity entitlements come from EAS credentials; run `eas build` once so it provisions them.
3. **Apple Foundation Models in the app** (§9 zero-download fallback): Siri already uses it. The next step is exposing it to the chat as a third local engine behind the same `streamCompletion` contract (an inline Swift module streaming `LanguageModelSession` snapshots).
4. **App Store prep:** see [`docs/APP_REVIEW.md`](docs/APP_REVIEW.md).

## Verification

Latest run, 2026-12-05 (iPhone 18 Pro simulator, iOS 27):

- `npm run typecheck` ✓ · `npm run lint` ✓ · `npm test` 242/242 ✓
- On-device inference: LFM2.5 1.2B (731 MB) downloaded in about 30 s, its SHA-256 matched the pinned value, the file is excluded from backup, and replies streamed at about 23 tokens/s (simulator speed, not an iPhone's).
- Auto routing kept a message containing a phone number on the device, and the reply showed the reason.
- A page shared from Safari was summarized on the device.

First run, 2026-09-27 (Xcode 27, iOS 27 simulator):

- `npm run typecheck` ✓ · `npm run lint` ✓ · `npm test` 135/135 ✓
- `expo-doctor` 19/20. The one failure is a stray `~/node_modules/react` in the home directory, outside this project; it doesn't affect EAS builds.
- `expo prebuild -p ios` ✓ and `xcodebuild` Debug for the simulator ✓ (only warnings, from inside the RevenueCat pod).
- Launched on an iPhone 17 simulator: bootstrap (SQLite migrations, MMKV, native module) runs and onboarding renders with no runtime errors.
- Phase 3 build: the app bundle embeds the WidgetKit extension and the share extension; `Metadata.appintents` lists `AskIntent` and `NewChatIntent` with all Siri phrases; `NSSupportsLiveActivities` is set.
- Phase 3 runtime (ad-hoc-signed simulator build, so the App Group entitlement is present): the app writes the widget and Live Activity layouts, initial props and a timeline snapshot into `group.com.example.hybridllm`, which is where the extension reads them.
- Not exercised: local inference speed, downloads, Face ID and IAP on real hardware; Siri, placing the widget, Live Activities and the share sheet (all need a device or interactive UI); Android builds.

Issues this surfaced and fixed: llama.rn 0.12.9 doesn't compile on RN 0.88 (moved to 0.13 RC); the local module's podspec needed a `homepage`; RevenueCat keys routed through `app.config` `extra` came through as `{}` when unset (now read from `EXPO_PUBLIC_REVENUECAT_*` at runtime); widget props containing `null` made `createWidget` throw during app start (props now use `""`, and widget registration is contained so it can never block launch); CocoaPods 1.15 can't read the Xcode project once App Intents are added (use ≥ 1.16).
