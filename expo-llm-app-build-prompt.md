# Build Prompt — Hybrid Local + BYOK LLM Client (Expo / React Native)

> Copy everything below into your AI coding agent (Claude Code, Cursor, etc.) as the starting instructions for this project. It encodes the product decisions and technical constraints from a September 2026 competitive analysis of the iOS multi-LLM client market.

---

## 0. Role and mission

You are a senior React Native / Expo engineer. Build an iOS-first, Android-compatible mobile app that lets a single person run large language models **fully on-device** and **bring their own API keys** for cloud providers, in one chat interface. The wedge is reliability and a genuinely unified hybrid experience — not another provider-count contest.

**One-line positioning:** "Every model you own, in one private app: on-device, your own keys, your own Mac."

Do not put any AI provider's brand name (Claude, GPT, Gemini, Grok, etc.) in the app name or icon. Pick a neutral, ownable name and placeholder it as `{{APP_NAME}}` throughout the code until the user supplies one.

---

## 1. Why this scope (market context — for your reference, not to reproduce to the user verbatim)

- Local-only apps (Private LLM, Locally AI, PocketPal AI) have polished on-device inference but no BYOK.
- BYOK apps (Pal Chat, LLMConnect, Wallai) treat local models as an afterthought and have real quality problems: messages sent out of order, providers advertised but broken, custom system prompts that don't persist.
- Nobody combines: automatic local/cloud routing, device-aware local model management, a cross-provider cost dashboard, and deep Apple integration (Shortcuts/App Intents/widgets/Live Activities) in one reliable app.
- Monetization in this category is anti-subscription: one-time unlock in the $5–$30 range, with a small optional subscription only for things that have ongoing cost (sync, team features).

Build for reliability first. Every complaint pattern above should map to something you explicitly test for.

---

## 2. Mandatory tech stack

- **Expo SDK 58** (targets iOS 27), **React Native 0.88**, **New Architecture required** — this is non-negotiable because `llama.rn` v0.10+ only supports the New Architecture.
- **TypeScript**, strict mode.
- **Expo Router** for navigation (file-based).
- **Development builds from day one via `expo-dev-client` + EAS Build.** This app cannot run in Expo Go — local inference, in-app purchases, widgets, and App Intents all require native modules. Set this up before writing feature code.
- State: **Zustand** for app state, **`react-native-mmkv`** for fast key-value persistence (chat lists, settings), **`expo-sqlite`** for structured data (conversations, messages, usage/cost logs).
- Secrets: **`expo-secure-store`** (Keychain-backed) — the only place API keys are ever written.
- Biometrics: **`expo-local-authentication`** to gate key reveal/edit and, optionally, app unlock.
- File/model downloads: **`expo-file-system`** + **`expo-background-task`** for resumable, background-capable downloads of multi-gigabyte model weights.
- Device info: **`expo-device`** — note that iOS does not expose RAM directly, so ship a static device-model → RAM-tier lookup table (see §10) rather than querying it at runtime.
- IAP: **`react-native-purchases`** + **`react-native-purchases-ui`** (RevenueCat). `expo-in-app-purchases` is discontinued; `expo-iap` is a viable open-source alternative if you want to avoid a RevenueCat account, but RevenueCat's prebuilt paywall UI and entitlement management fit this app's tiering better.
- Native platform depth: **`expo-widgets`** (alpha, iOS-only, home screen widgets + Live Activities, no hand-written Swift needed for basic layouts) and **`expo-app-intents`** (alpha, Siri/Shortcuts/Spotlight entry points). Both require development builds, not Expo Go. Where these alpha packages fall short, fall back to a small native Swift extension via a config plugin (e.g. the pattern used by `expo-apple-targets`) rather than ejecting the whole project.

Scaffold with:
```
npx create-expo-app@latest {{app-slug}} --template
npx expo install expo-router expo-dev-client expo-secure-store expo-local-authentication expo-file-system expo-background-task expo-sqlite expo-device expo-widgets expo-app-intents
npm install llama.rn zustand react-native-mmkv react-native-purchases react-native-purchases-ui
```

---

## 3. Core architecture

### 3a. Local inference
Use **`llama.rn`** (React Native binding of `llama.cpp`) as the on-device inference engine, running **GGUF** models with Metal acceleration on iOS. This is a proven choice for this exact category — PocketPal AI, one of the established local-only competitors, is itself built on React Native with `llama.cpp` bindings, so the stack has a track record here.

- Curate 4–6 starter models pulled from Hugging Face GGUF repos, spanning the RAM tiers in §10 (e.g., a ~1–3B model, a ~3–4B model, a ~7–8B model gated to 12 GB+ devices).
- Do not ship model weights inside the app bundle. Download post-install, in the background, resumable, with SHA-256 verification — this mirrors how Private LLM, PocketPal, and Locally AI already operate and stays inside App Store Guideline 2.5.2 (which targets downloadable *executable code*, not model data). Never ship or fetch anything that behaves like remote executable logic (scripts, plugins) — that line matters more than the weights themselves.
- Show a "why this model" explanation and a live storage budget with auto-eviction for old models.
- **Stretch goal, not MVP:** Apple's MLX framework generally out-performs `llama.cpp` on Apple Silicon but has no official React Native bridge. If you pursue it later, wrap it in a small custom Expo Module (Swift) rather than trying to find a ready-made JS package.

### 3b. Cloud BYOK
Define one internal `Provider` interface and implement adapters against it — do not special-case providers throughout the UI layer:
```ts
interface Provider {
  id: string;                 // 'openai' | 'anthropic' | 'google' | 'xai' | 'mistral' | 'deepseek' | 'groq' | 'perplexity' | 'openrouter' | 'custom'
  displayName: string;
  baseUrl: string;
  buildHeaders(apiKey: string): Record<string, string>;
  streamCompletion(request: NormalizedChatRequest): AsyncIterable<NormalizedChatChunk>;
}
```
- Ship adapters for: OpenAI, Anthropic, Google Gemini, xAI Grok, Mistral, DeepSeek, Groq, Perplexity, OpenRouter, and a generic **"custom OpenAI-compatible endpoint."** That last one is what covers Ollama and LM Studio running on a home Mac over LAN (see §5, Phase 3) without writing bespoke integrations for each.
- Streaming: parse Server-Sent Events off `fetch`'s `ReadableStream`. Test this specifically on-device (not just simulator) — this is exactly the kind of thing BYOK competitors get wrong (LLMConnect reviews report messages arriving out of order).
- Normalize every provider's streamed output into one internal message-chunk shape before it reaches the chat UI, so local and cloud responses render identically.

### 3c. Security
- API keys live **only** in `expo-secure-store`. Never log them, never send them to any server you control, never proxy cloud requests through your own backend.
- Gate key entry/reveal behind Face ID (`expo-local-authentication`).
- This is a real differentiator, not boilerplate: independent research (Wake Forest University, reported June 2026) found the majority of iOS AI chatbot apps tested exposed paid AI access through plaintext keys, open relays, or replayable tokens, and most hadn't fixed it three months later. Make "your keys never leave your device, never touch our servers" an explicit, visible claim in onboarding and marketing copy — and make sure the implementation actually earns it.

---

## 4. Screens and navigation

1. **Onboarding** — 3 steps: (a) pick a priority (privacy / quality / cost — this drives the default routing rule), (b) auto-download a fitting local model for the device's RAM tier, (c) optionally paste one cloud API key, with the consent screen from §6 shown before that key is ever used.
2. **Conversations list** — searchable, with a per-conversation badge showing which model(s) answered.
3. **Chat screen** — model/provider picker in the composer, streaming responses, a visible indicator of whether the current turn is running locally or in the cloud, and an inline cost estimate on cloud turns.
4. **Models & Providers settings** — two tabs:
   - *Local*: catalog with device-fit badges, download progress, storage used, delete/evict controls.
   - *Cloud*: per-provider key entry (Face ID-gated), connection test, and the per-provider consent toggle.
5. **Routing rules** — simple rule builder: "use local when offline," "use local for anything under N tokens," "always ask before using cloud," etc.
6. **Usage & cost dashboard** — spend by provider and by day/week/month, using each provider's published per-token pricing; token counts only, no telemetry leaves the device.
7. **LAN / Mac bridge** (Phase 3) — add a custom endpoint pointing at a local Ollama/LM Studio server.
8. **Paywall** — RevenueCat-driven, shown when a second cloud provider, routing rules, the cost dashboard, or sync is touched from the free tier.
9. **Settings** — theme, export/delete data, sync (if subscribed), about/legal.

---

## 5. Feature scope, by phase

**Phase 1 — MVP core**
- Chat UI, one local model + one BYOK cloud provider, streaming for both.
- Keychain-backed key vault, Face ID gate, per-provider consent screen.
- Background-resumable model download for the local model.
- Conversation history stored in `expo-sqlite`.

**Phase 2 — the differentiation this app is for**
- Full provider adapter set (§3b) and full local model catalog with device-aware recommendations.
- Routing rules engine (manual toggle at minimum; rule-based as a stretch).
- Cross-provider usage/cost dashboard.
- RevenueCat paywall and entitlements.

**Phase 3 — native depth**
- Shortcuts/Siri via `expo-app-intents` ("ask {{APP_NAME}} …" without opening the app).
- Home screen widget and a Live Activity for long generations via `expo-widgets`.
- Share extension (send selected text/links into the app).
- LAN bridge to Ollama/LM Studio.

**Phase 4 — sync and team**
- End-to-end encrypted cross-device sync (subscription-gated).
- Team plan: shared provider keys, per-member budgets, usage visibility.

Build and ship Phase 1 and 2 before touching Phase 3 — the native-integration work is real engineering effort and should not delay a working hybrid MVP.

---

## 6. Consent and compliance, built in from the start

- **Guideline 5.1.2(i):** before the *first* request to any given cloud provider, show a specific consent screen naming that provider and stating that the message content will leave the device and go to it. Store the consent per-provider; re-show it if the user adds a new provider later. On-device-only inference needs no such screen.
- **Guideline 4.2 / 4.3 ("wrapper" rejections):** ship at least one native-feeling feature beyond chat before submitting — Shortcuts/App Intents, a widget, or the share extension all count. A single-provider chat skin is the rejection pattern to avoid; this app clears it by design as long as Phase 3 isn't skipped entirely.
- **Guideline 4.1(c):** no other developer's brand (provider names) in this app's name or icon.
- **Age rating:** if you ever offer uncensored/abliterated local models, set the rating to 17+/18+ accordingly, matching what Cloaked and Pal Chat already do.
- **Security posture:** Keychain-only key storage, no server-side proxying of API calls — write this once as an architectural rule and enforce it in code review, since it's also your compliance answer to 5.1.2(i).

---

## 7. Monetization

- **Free:** on-device models + exactly one configured cloud provider (matches the free tier pattern used by Wallai and LLMConnect — it lets people feel the hybrid value before paying).
- **Pro, one-time purchase, ~$19.99–$29.99, Family Sharing enabled:** unlimited providers, routing rules, the cost dashboard, agentic/tool use, widgets, Watch.
- **Optional subscription, ~$2.99–$4.99/month:** only for line items with genuine ongoing cost — encrypted sync and team features. Keep it well under the ~$69/yr ceiling competitors charge.
- Treat any "credits pack for users without their own key" as a break-even onboarding convenience, not a margin source — once Apple's cut is out, token resale margin is close to zero, which is exactly why this app is priced for software, not tokens.
- Implement entitlements and the paywall with RevenueCat (`react-native-purchases` + `react-native-purchases-ui`), tested on real devices (IAP does not work in Expo Go or simulators).

---

## 8. Reliability bar (this is the actual competitive moat)

The research is unambiguous that BYOK competitors lose users to bugs, not to missing features. Before calling any phase "done":
- Maintain an automated, per-provider integration test suite (a fixed test conversation run against every configured provider, checked for correct streaming order and content).
- Publish an in-app "provider compatibility" status page the user can see.
- Handle new-model rollouts (parameter or endpoint changes from providers) as a same-week fix, not a backlog item.
- Specifically regression-test: message ordering under rapid sends, custom system prompts persisting across app restarts, and safe behavior when local context limits are hit (don't silently drop history — show the user what happened).

---

## 9. Non-functional requirements

### Device RAM tiers (design targets, September 2026 hardware)
| Device class | RAM | Local model ceiling (4-bit) |
|---|---|---|
| iPhone 14 series, 15 / 15 Plus | 6 GB | ~1–3B |
| iPhone 15 Pro/Pro Max, 16-series, 17, 17e | 8 GB | 3–4B comfortably; 7–8B possible but slow, may be killed under memory pressure |
| iPhone Air, 17 Pro/Pro Max, 18 Pro/Pro Max | 12 GB | 7–8B class |
| M-series iPad Pro (16 GB config) | 16 GB | ~14B class |

- Default to the 8 GB tier as the mass-market target: a 3–4B local model plus Apple's on-device foundation model as a zero-download fallback.
- Handle thermal throttling explicitly: sustained local inference heats the device and slows generation; surface this to the user rather than letting the UI look frozen.
- Background execution is limited on iOS — long downloads and long generations both need `expo-background-task` plus clear in-app notifications when work continues or pauses.
- Offline mode: local-only chat must work with no network at all; the app should degrade gracefully (disable cloud-only UI, don't error loudly) when offline.

---

## 10. Suggested build order

1. Scaffold the Expo project, dev client, EAS Build pipeline. Confirm a bare "hello world" runs on a physical device before adding any native modules.
2. Wire `expo-secure-store` + Face ID gate + one provider adapter (OpenAI) end-to-end with streaming chat. This proves the BYOK core.
3. Add `llama.rn`, one curated GGUF model, and background-resumable download. This proves the local core.
4. Build the unified chat UI that can address either path, plus the consent flow (§6).
5. Add the remaining provider adapters and the local model catalog with RAM-tier awareness.
6. Add routing rules and the cost dashboard.
7. Integrate RevenueCat and gate Pro features.
8. Add Phase 3 native integrations (`expo-app-intents`, `expo-widgets`, share extension, LAN bridge).
9. Build the per-provider automated test harness from §8 before submission.
10. Prepare App Store submission: reviewer notes explaining BYOK + local inference, a demo mode that runs the local model with no keys required, and the compliance checklist from §6.

---

## 11. Explicit anti-patterns — do not do these

- Do not proxy any cloud API call through a server you control.
- Do not store API keys anywhere but Keychain (`expo-secure-store`).
- Do not ship the app as effectively a single-provider chat skin — that's the exact rejection pattern to avoid under 4.2/4.3.
- Do not default to a subscription for anything without ongoing marginal cost.
- Do not block the local model download to the foreground only (a specific complaint about Private LLM) — make it background-resumable.
- Do not silently truncate conversation history when a local context window is exceeded — tell the user.
- Do not use any provider's brand name in the app name or icon.

---

## 12. Before you start building

If anything below is still open, ask a clarifying question before writing code rather than guessing silently:
- Final app name and bundle identifier.
- Whether Android support is in scope for v1, or iOS-only first (the architecture above supports both, but Shortcuts/App Intents/widgets/Live Activities are iOS-only by nature).
- Which cloud providers to launch with in Phase 1 beyond OpenAI (recommend adding Anthropic and Google next, given their popularity in this category).
- Whether to use RevenueCat (recommended) or `expo-iap` for purchases, if avoiding a third-party IAP backend is a priority.

Otherwise, proceed in the order given in §10.
