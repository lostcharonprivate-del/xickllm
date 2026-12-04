# App Store submission kit

## Reviewer notes (paste into App Store Connect › App Review Information)

> XICKLLM is a private AI chat client. It runs open-weight language models entirely on the device (llama.cpp via Metal), and it can also use cloud AI providers with an API key the user brings. We have no servers: keys are stored only in the device Keychain, and requests go directly from the device to the provider the user selected.
>
> **Testing without an API key (demo mode):** complete onboarding, tap **Download** on step 2 (Qwen3.5 2B/4B, ~1.3–2.7 GB, Wi-Fi), then **Skip, on-device only** on step 3. Start a chat; every reply is generated on the device and labelled "On device". Airplane mode works too.
>
> **Model downloads** are model weights (data), not executable code. They come from Hugging Face, are pinned to a specific commit, verified against their SHA-256, and excluded from iCloud backup.
>
> **Third-party AI disclosure (5.1.2(i)):** before any message is sent to a cloud provider for the first time, a screen names the provider and states that message content will leave the device and go to it. Consent is stored per provider and can be withdrawn in Models › [provider].
>
> **Pro** is a one-time non-consumable purchase with Family Sharing. Restore is on the Pro screen.
>
> **Siri / Shortcuts:** "Ask XICKLLM" answers with Apple's on-device model on Apple Intelligence devices (nothing leaves the device); on other devices it asks to continue in the app. The Share extension accepts text and links.

## Compliance checklist

| Guideline | Requirement | Where it's met | ✓ |
|---|---|---|---|
| 5.1.2(i) | Name the provider and disclose that content leaves the device before the first request | `PromptHost` consent sheet; `needsConsent` checked in `engine.ts` for every cloud turn, the compat check, and onboarding | ☐ verify on device |
| 5.1.2(i) | Re-ask for a new provider / changed endpoint | consent per `instanceId`, bound to host (`consent.test.ts`) | ✓ |
| 5.1.1 | Privacy policy URL in App Store Connect + in-app | About & privacy screen; **add the policy URL** | ☐ |
| 4.2 / 4.3 | More than a chat wrapper | on-device inference, LAN bridge, routing, Siri/Shortcuts App Intents, Home Screen widget, Live Activity, share extension | ☐ verify on device |
| 4.1(c) | No provider brand in name or icon | `brand.json` placeholder; check the final icon | ☐ |
| 2.5.2 | No downloaded executable code | only GGUF weights, hash-verified (`catalog.ts`) | ✓ |
| 2.23 / Data Storage | Re-downloadable data not backed up | `excludeFromBackup` on the models directory and files | ✓ |
| 3.1.1 | IAP for digital features; restore available | RevenueCat; restore button | ☐ test in sandbox |
| 3.1.2 | No subscription for things without ongoing cost | Pro is one-time; sync is the only future subscription | ✓ |
| Age rating | 17+ only if uncensored models are offered | catalog has instruction-tuned official releases only; rate accordingly | ☐ |
| Export compliance | `ITSAppUsesNonExemptEncryption` | set to `false` (HTTPS/Keychain only) | ✓ |
| Local network | Usage description for LAN bridge | `NSLocalNetworkUsageDescription` | ✓ |
| Face ID | Usage description | `expo-local-authentication` plugin string | ✓ |

## Before submitting

- [ ] Final name, icon and bundle id in `brand.json`; neutral icon (no provider marks)
- [ ] Physical-device pass on a 6 GB, an 8 GB and a 12 GB iPhone: download, background resume, kill during download, local chat, memory warnings
- [ ] `npm run test:providers` green for every provider the app lists
- [ ] RevenueCat products created, sandbox purchase + restore + Family Sharing tested
- [ ] Phase 3 features verified on device (Siri "Ask", widget, Live Activity, share extension)
- [ ] Privacy nutrition label: "Data Not Collected" (true as built: no analytics, no backend)
