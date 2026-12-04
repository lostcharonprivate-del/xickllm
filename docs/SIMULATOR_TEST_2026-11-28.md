# On-device verification — iPhone 18 Pro simulator (2026-11-28)

**What this is.** A live, on-device test run that verifies the five security fixes made on 2026-10-30
(see `docs/SECURITY_REVIEW.md` and `~/security-audit-skill/LLM_app/run-1/`) and settles the two
`/security-audit` needs-validation leads that only a running build can reach. Every check ran against
**local-only** stand-in servers (bound to `127.0.0.1`), with **dummy keys**; no real provider was ever
contacted, and the user's data never left the machine.

**Device / build.** iPhone 18 Pro simulator, iOS 27.0 (UDID `66313A14-…665E3`), Xcode 27.0, a **Debug
dev-client build** on Hermes, connected to Metro. App bundle `com.example.hybridllm`.

**Baseline (before the run):** `npm run typecheck` = 0, `npm run lint` = 0, `npm test` = **211/211** (16 files).

**Method.** The app was built and launched from Xcode, driven through a purpose-built XCUITest HTTP command
server (real taps/typing/snapshots on `:8123`), with app state and in-runtime measurements taken over Metro's
Hermes debugger socket (CDP). Five local stand-in servers provided an OpenAI-compatible LAN model, a
key-echoing endpoint, a "cloud" endpoint, adversarial web pages, and a loopback dev-server proxy. Findings
were then put through a 5-agent adversarial review that tried to refute each verdict against its evidence
files; the scope notes below come from that pass.

> **Independence note.** This run is not a clean-room audit. The same session that wrote the fixes wrote the
> harness and the stand-in servers. The verdicts rest on observed on-device behaviour plus controls, but a
> second party reproducing them from the evidence snapshot would make them stronger.

---

## 1. Result summary

| Area | Claim under test | Verdict | Confidence |
|---|---|---|---|
| **Fix 1** — SQLite `secure_delete` | Deleting a chat leaves no plaintext residue in `app.db`/WAL | **PASS** (scoped to `deleteConversation`; a limit was found later, §8) | High for the path tested |
| **Fix 2** — in-stream error redaction | A provider error that echoes the key shows `[redacted]`, key not stored | **PASS** (OpenAI-compatible adapter) | High on the tested adapter |
| **Fix 3** — sensitive-local over history | PII anywhere in a chat keeps a later benign Auto turn off the cloud | **PASS** | High |
| **Fix 4** — quadratic HTML stripping | Shipped share parser is near-linear; UI doesn't freeze on a 2 MB hostile page | **PASS** | High |
| **Fix 5** — prototype-key deep links | `chat/constructor` etc. show "Chat not found", app survives | **PASS** (behavioural) | High behaviourally; see scope |
| **Lead v2** — dev-client bundle loading | A debug build runs a bundle from an arbitrary host named in a launch link | **CONFIRMED (benign)** — by-design dev-client exposure | High |
| **Lead v3** — Markdown recursion | A stored reply with a long marker run crashes the chat **and the Chats list** | **CONFIRMED + escalated** | High |

Two leads (Siri on a locked device, v1; widget title in Today View, v8) remain un-settleable on the
simulator and are unchanged.

**Follow-ups.** v3 was fixed and re-verified the same day (§7). A post-delete checkpoint failure found
during cleanup (`SQLITE_LOCKED`) was fixed and re-verified on 2026-11-29 (§8). The review of that fix
also found a limit of Fix 1 that is still open: `secure_delete` can leave a fragment of a deleted chat in
`app.db` (§8, "Still open").

---

## 2. Fix verifications

### Fix 1 · `secure_delete` — PASS (scoped to `deleteConversation`)

Sent a chat carrying a unique marker through the LAN model, then deleted it from the UI (Chat settings →
Delete). Byte-scanned the app container and the app-group container for the marker (UTF-8 + UTF-16LE) before
and after.

- **Before:** marker ×4 in `app.db-wal`, ×1 in the widget app-group plist. `app.db` itself: 0.
- **After the UI delete:** `app.db-wal` truncated to **0 bytes**, 0 marker hits anywhere, widget snapshot
  cleared (`recentTitle`/`recentUrl` emptied).
- **Controls (CDP-driven, pragma toggled on the live connection):** the same `repo.deleteConversation` path
  with `secure_delete = 0` left the marker ×2 in `app.db`; with `secure_delete = 1`, 0.
- **Live pragmas read back from the app's own connection:** `secure_delete=1`, `journal_mode=wal`,
  `foreign_keys=1`.

**Scope (from the adversarial pass).** Because the live rows sat only in the WAL, the UI run's "0 after"
primarily demonstrates the **`wal_checkpoint(TRUNCATE)`** after delete; the `secure_delete` page-overwrite
itself is shown by the separate controls. `deleteAll` (which adds `VACUUM` + a double checkpoint) was **not**
exercised on device. The scan is a host-side byte count of container files — it does not inspect SQLite
free-list/unallocated pages or APFS-level remnants, and the simulator has no Data Protection, so this is not
a forensic guarantee. Evidence: `07-scan-before-delete.txt`, `07-scan-after-delete.txt`,
`07-negative-control-secure-delete-off.txt`, `07-control-secure-delete-on.txt`, `07-pragmas.json`.

### Fix 2 · in-stream error key redaction — PASS (OpenAI-compatible adapter)

Added a LAN endpoint with a **prefix-less dummy key** (`Tz4K…c0Ya` — matches none of the generic
`KEY_PATTERNS`), pointed at an endpoint that echoes the bearer token back inside a 200-status stream error,
in two shapes (JSON error body and a non-JSON stream line).

- The key reached the endpoint as a `Bearer` header (confirmed in the stub log) — so redaction was genuinely
  exercised, not a no-op.
- Both error bubbles showed `[redacted]`; so did the stored `messages.error` rows.
- Byte-scan of both containers for the key and its last-8 suffix: **0 hits**.
- **Control:** `ProviderError` built **without** `secrets[]` keeps this key; **with** `secrets[]` it becomes
  `[redacted]`. This isolates the fix (the `secrets[]` threading) from the generic pattern list.

**Scope.** Only the OpenAI-compatible (custom/LAN) adapter was run on device; Anthropic and Google adapters
carry the same `secrets` threading in source but were not exercised here. The Keychain (which holds the key
**by design**) was not inspected. The console-capture check returned 0 lines with **no positive control**, so
it's a weak negative on its own — the strong evidence is the byte-scan + the redaction control. **Note:** iOS
offered to save the key to Passwords (see §4), which is outside the scanned paths. Evidence:
`08-db-and-console.json`, `08-key-scan.txt`, `08-control.json`, `logs/stub-18081.jsonl`,
`08-json-error-bubble.png`, `08-nonjson-error-bubble.png`.

### Fix 3 · sensitive-local over conversation history — PASS

With simulated Pro on and priority = Quality, set up a non-LAN "cloud" endpoint. **Conversation A:** sent an
email address to the LAN model, then switched the composer to **Auto** and sent a benign follow-up ("What is
the capital of France?"). The app showed the exact sensitive-rule banner — *"This conversation contains
personal details, so it stays on device…"* — and the cloud stub received **0 requests**. **Control
conversation B** (a fresh Auto chat, benign only) showed the cloud consent sheet first, then — on Allow —
reached the cloud stub with only the system + benign messages. A direct `decideRoute` control confirms
new-message-only input routes to cloud, whole-history input routes to `none`.

**Scope.** The banner string is returned **only** by the sensitive branch of `decideRoute`, and the benign
prompt contains no PII, so the rule can only have fired on history — but the device had no on-device model
installed, so this proves "not sent to cloud," and the cloud's reachability rests on control B a minute
later (a strong inference, not a same-conversation demonstration). The `preFix` comparison is a synthetic
`decideRoute` call, not a pre-fix build. Only one PII type (email, in a user message) and one history shape
were exercised. Evidence: `09-pii-history-auto.png`, `09-control-cloud-consent.png`,
`09-control-cloud-reply.png`, `09-control-decideRoute.json`, `logs/stub-18082.jsonl`.

### Fix 4 · quadratic HTML stripping — PASS

Timed the five **pre-fix** regex literals and the **shipped** `htmlToText`/`sharedText` inside the app's own
Hermes runtime, then drove the real Safari → Share → XICKLLM flow on adversarial pages.

| Input (2 M chars unless noted) | Pre-fix regex (Hermes, @32 k) → extrapolated @2 M | Shipped function (Hermes, full 2 M) |
|---|---|---|
| `"<"` run | tags: 2,398 ms, exponent 2.01 → ~**2.5 h** | `htmlToText` **535 ms** |
| `"<!--"` run | — | `htmlToText` **323 ms** |
| `"<title>"` / `"<main>"` / `"<nav>"` | title/main/blocks: 642–748 ms, exp ≈2.0 → ~45 min | 269 / 278 / 413 ms |
| trailing whitespace (2 M spaces) | sharedText: 2,101 ms, exp 1.96 → ~1.8 h | `sharedText` **86 ms** |
| a normal page | — | **~0 ms**, title + text extracted |

Real UI: sharing `evil.html` (2 M `<`), the share screen rendered the shortened content in **1.5 s** (incl.
app switch + fetch + parse); a JS-thread heartbeat during the parse showed **p50 4 ms** with a single ~0.5 s
blip (matching the 535 ms direct `htmlToText` timing) and no multi-second freeze. `blank.txt` (2 M spaces)
→ "No readable text…", heartbeat p50 4 ms. Normal page → title + readable text.

**Scope.** The "pre-fix minutes/hours" figures are **extrapolations** from a measured exponent ≈2.0 (the old
code was timed at 4 k–32 k, not run at 2 M). The shipped timings were on the Mac's Hermes; an A-series phone
may be slower, but the worst case is bounded by the 2,000,000-byte page cap. **Observation:** the app fetches
the shared URL **twice** (two GETs ms apart, confirmed in the stub log) — harmless but real; the StrictMode
explanation wasn't proven. Evidence: `10-hermes-share-timing.json`, `10-share-evil-heartbeat.json`,
`10-share-blank-heartbeat.json`, `10-share-*.png`.

### Fix 5 · prototype-key deep links — PASS (behavioural)

Opened `hybridllm://chat/{constructor,__proto__,hasOwnProperty,toString,valueOf}`. Every one showed **"Chat
not found,"** no error overlay, and the app process was unchanged (pid stable across all five). A real-UUID
link still opened its chat with messages.

**Scope (important).** The UUID-format guard in `src/app/chat/[id].tsx` sets the id to `''` for any non-UUID,
so all five strings take the `!id` → "Chat not found" branch and **never reach `own()`**. So these links
confirm the route is *safe*, but they do **not** independently exercise the `Object.hasOwn` own-property
lookups — those guard a different path (a validly-formatted but unknown id used as a map key). `Object.hasOwn`
is present in this Hermes (checked directly), and the own-vs-plain control shows plain `s.streams[k]` returns
`function`/`object` for prototype keys while `own()` returns `undefined`. The sibling dynamic routes
(`conversation/[id]`, `local-model/[id]`, `provider/[id]`) and `chats/index.tsx`'s plain `streams[item.id]`
index were **not** tested for prototype keys. Evidence: `11-deeplinks.txt`, `11-chat-__proto__.png`,
`11-real-chat-link.png`, `11-control.json`.

---

## 3. Confirmed needs-validation leads

### Lead v2 · dev-client loads a bundle from an arbitrary host — CONFIRMED (benign), by design

A dev-launcher deep link naming an **arbitrary loopback host** (`hybridllm://expo-development-client/?url=
http://127.0.0.1:18090`, a proxy — **not** Metro) caused the debug build to HEAD-probe that host, fetch the
bundle from it, and run it: a marker the proxy injected into the bundle (`globalThis.__AUDIT_INJECTED`) was
confirmed live in the app's Hermes runtime. The fixture was **benign** — an inert marker only; it reads no
key store, and real-key exfiltration remains an **inference** (as the audit stated).

**Framing (from the review).** This is the **documented expo-dev-launcher behaviour** in a **Debug**
build — not an app-code vulnerability. The launcher is compiled out of Release/preview/production
(`debugOnly`), so this does not reach shipped users. Two wording corrections to the earlier note: iOS **did**
show its system *"Open in XICKLLM?"* prompt the first time (so "no in-app prompt" is accurate, but "no prompt
at all" is not); and the no-prompt-on-repeat behaviour is because the scheme was already confirmed earlier in
the session. The residual question the audit raised stands: **do any development builds run on devices that
hold real provider keys?** If yes, restrict dev builds to throwaway-key devices. Evidence:
`12-v2-proxy-bundle-injected.txt`, `12-v2-runtime-marker.txt`, `logs/devproxy.jsonl`. (The `12-v2-*.png`
screenshots show a stale share screen; the log + runtime marker are the real evidence.)

### Lead v3 · Markdown recursion — CONFIRMED and **escalated beyond the audit**

The app's real `parseMarkdown` is quadratic then throws `RangeError: Maximum call stack size exceeded` on
Hermes for a line of `a` + a long `*`/`_`/`~` run (`*` crashes by n≈24 k; `_`/`~` by n≈12 k; a plain 200 k
single-line reply takes ~4.9 s).

**The escalation:** `markdownPreview` — used by the **Chats-list query** (`repo.listConversations`, via
`src/lib/db/repo.ts:212`) — throws from **~2,549 `*` chars** (≈3,402 for `_`/`~`), far below the audit's
assumed-safe 9,600-char preview cap. Inserting one stored assistant reply of `a`+3,000 `*` made
`repo.listConversations()` itself throw, and on a **cold start** the dev build showed the LogBox red box
(`RangeError` at `markdown.ts:272`, `plainInline`). Because `useConversations` has **no `.catch`** and no
route `ErrorBoundary` exists, the list's data stays `null`. Deleting the row via the repo restored the list.

**Scope (from the review).** `listConversations` previews only the **latest** non-event message per chat and
only if it's an assistant reply, so the user can work around a poisoned preview by sending another message in
that chat (reachable via a `chat/<uuid>` deep link) or by using search. The fully-blank list is **inferred
from source** for the release case (the in-session requery screenshot still rendered the three chats behind a
red toast; the cold-start screenshot is the full-screen red box). Release behaviour (no LogBox) was not run.
The payload was inserted via `repo.beginTurn`/`finishAssistant`, bypassing the real stream path — no length
cap was found in `engine.ts`/providers, so a streamed reply would plausibly store verbatim, but that end-to-
end path wasn't demonstrated. **This remains a real, fixable availability bug** (bound the recursion / cap
the preparse / add an `ErrorBoundary` on the chat route and a `.catch` in `useConversations`). Evidence:
`12-v3-markdown-hermes.json`, `12-v3-preview-threshold.json`, `12-v3-listConversations.json`,
`12-v3-coldstart-chats.png`, `12-v3-recovered.json`.

---

## 4. New observations

- **iOS "Save Password?" on the key field.** After typing an API key into the LAN/provider key field
  (`secureTextEntry`, and `ProviderKeyForm` sets `textContentType="password"`), iOS offered to save it to
  Passwords. Accepting would place the key in the system Passwords store (and, with iCloud Keychain on, sync
  it) — outside the app's `THIS_DEVICE_ONLY` Keychain item and outside the scanned paths. This is the
  concrete, on-device form of **open finding F6**; set `textContentType="oneTimeCode"` / `autoComplete="off"`
  and `passwordRules` to suppress the offer. Evidence: `08-ios-save-password-prompt.png`.
- **Shared URL fetched twice** (see Fix 4). Harmless; worth a one-line guard if the double request to a
  user-pasted host is undesirable.

## 5. Environment changes made to get the build running (disclosure)

These were needed only to compile/run locally; none touch app code or the fixes:

1. **`ios/.xcode.env.local`** — repointed `NODE_BINARY` from a removed Homebrew Cellar path
   (`…/node/26.0.0/bin/node`, deleted by a Node upgrade) to `/opt/homebrew/bin/node`. Backup saved.
2. **`ios/Pods/React-Core-prebuilt/React.xcframework`** — the `React` binary was missing from all three
   slices (corrupted on Oct 12); restored from the local Debug tarball via RN's own
   `replace-rncore-version.js`. (`ios/` is generated/CNG; this is a Pods artifact, not hand-edited source.)
3. Closed a stray standalone `XICKLLM.xcodeproj` window in Xcode so the workspace could load the app scheme.
4. `open -a Simulator` by path fails on Xcode 27 (not blocking; used `simctl`).

## 6. Reproduction & evidence

Durable snapshot (survives a scratch wipe): **`~/xickllm-simtest-evidence/`** — 70 screenshots + JSON, the
stand-in request logs (`logs/`), the harness/stub/CDP scripts (`scripts/`), `PROGRESS.md`, and the
adversarial-review journal (`adversarial-review-journal.jsonl`). The XCUITest driver, the stubs
(`127.0.0.1:18080-18083`, `18090`), and the Hermes CDP client are all in `scripts/`.

## 7. Follow-up — v3 fixed and re-verified on device (same day)

**Root cause.** `parseInline` recursed once per emphasis opener with no depth or work limit,
rescanned marker runs at every level, and copied `text.slice(i)` for every character.

**Fix (`src/lib/chat/markdown.ts`).**
- Emphasis and link nesting stop at `MAX_INLINE_DEPTH = 8`. Deeper markers stay literal; real replies nest
  two or three levels.
- Each top-level `parseInline` call gets a scanning budget of `4,000 + 40 × length`. Once it is spent, the
  rest of the text is kept as literal text, so cost is linear in the input.
- Scanning is index-based (no per-character slice). `findClose` counts backticks incrementally instead of
  re-splitting the prefix on every candidate.

**Defence in depth.**
- `RichText` falls back to plain text if parsing ever throws.
- `repo.listConversations` builds each preview through `safePreview`, so one bad row can't fail the whole
  list.
- `useConversations` handles a rejected load instead of staying `null` forever.
- `chat/[id]` exports an `ErrorBoundary` with **Try again** and **Chat settings** (where the chat can be
  deleted without rendering its messages).

**Equivalence.** A differential fuzz of the old and new parsers over **60,000** random Markdown-ish strings
found **0** differences. Realistic replies of 12 k, 61 k and 246 k characters also parse identically. The
budget never triggers on ordinary text.

**On-device results (Hermes, iPhone 18 Pro):**

| Check | Before | After |
|---|---|---|
| Hostile inputs (`*`/`_`/`~` runs up to 250 k, 200 k plain line, 240 k of unclosed openers, 4,000 hostile paragraphs) | `parseMarkdown` crashed at 12 k–24 k; preview at ~2.5 k; plain 200 k took 4.9 s | 48 cases, **0 throws**, slowest 531 ms |
| Stored reply of `a` + 30,000 `*`, then cold start | List query threw at 3,000 | List query succeeds; Chats list renders every chat, hostile preview shows `a*` |
| Opening the hostile chat | — | Renders as text, JS thread responsive, app pid unchanged |

**Gate.** Typecheck 0, lint 0, **219/219** tests. New tests cover hostile replies (`markdown.test.ts`, 6
cases) and the preview fallback (`src/lib/db/safePreview.test.ts`).

**Not covered.** A Release build was not run. The fix reduces each parse to linear time but does not change
that `RichText` re-parses the whole reply on every streamed frame. Evidence: `v3fix-hermes-after.json`,
`v3fix-insert-and-list.json`, `v3fix-coldstart-chats.png`, `v3fix-open-hostile-chat.png`, and the
differential in `v3fix/`.

**New finding during cleanup (Fix 1 path).** `deleteConversation` can reject with `SQLITE_LOCKED` even
though its `DELETE` already committed. The `wal_checkpoint(TRUNCATE)` that follows fails when other queries
on the same connection are in flight, such as the list and widget refreshes a previous delete's `bump`
started. The user would see a failed delete (no dismissal), and the WAL keeps old frames until the next
checkpoint. Suggested fix: make the post-delete checkpoint best-effort with a short retry, and checkpoint
again at launch. **Fixed on 2026-11-29; the cause turned out to be broader (§8).**

## 8. Follow-up — post-delete checkpoint fixed and re-verified on device (2026-11-29)

**Root cause.** expo-sqlite runs each query as several native calls on the app's one connection, from a
*concurrent* dispatch queue (`node_modules/expo-sqlite/ios/SQLiteModule.swift:9`). `runAsync` steps the
first row, and a later call finalizes the statement. A `SELECT` therefore holds a read transaction across
calls, and other calls on the connection run in between. SQLite won't checkpoint a connection that has any
open transaction: `sqlite3BtreeCheckpoint` returns `SQLITE_LOCKED`, "database table is locked" (bundled
SQLite 3.53.3). `VACUUM` likewise refuses while statements are in progress. The delete paths ran
`PRAGMA wal_checkpoint(TRUNCATE)` (and `deleteAll` a `VACUUM`) right after the `DELETE`. So any overlapping
read made a committed delete throw: the Chats list, the widget refresh, or a chat reloading after a stop.
There was also a silent gap. When another connection held an older snapshot, the checkpoint didn't throw.
It returned `busy = 1` and left the WAL in place, and the old code ignored that.

**Fix.**
- `src/lib/db/readGate.ts` (new). Reads register with a `ReadGate`. Maintenance runs through `exclusive`,
  which waits for the reads in flight and holds new ones back while it runs. It gives up after 2 s rather
  than stall reads behind a stuck one.
- `src/lib/db/repo.ts`. Every top-level read goes through the gate. The checkpoint, and `deleteAll`'s
  `VACUUM`, are best-effort:
  - They never throw once the rows are gone.
  - They treat `busy = 1` as unfinished.
  - Unfinished work stays owed. One retry timer (250 ms, 2 s, then 10 s) runs whatever is still owed when
    it fires. An owed `VACUUM` rides along with the next checkpoint, and runs only once.
- `src/lib/db/client.ts`. Every launch runs the checkpoint before anything reads. This finishes one that an
  app kill left owed.
- Screens.
  - The Chats-list and Chat-settings deletes show an alert if the delete itself fails, and refresh the list
    either way. Chat settings dismiss only on success.
  - "Delete all data" now runs from `src/lib/security/deleteAllData.ts`:
    - The API keys go first, before the slower database wipe.
    - Every step runs even if another fails.
    - A provider whose key couldn't be removed stays listed, so the user can try again.
    - One alert lists whatever wasn't deleted.

    Before, it stopped at the first failure (a failed post-delete `VACUUM` included), and it deleted the
    keys last.

**On-device results (iPhone 18 Pro, same Debug build):**

| Check | Before | After |
|---|---|---|
| 30 deletes, each overlapping 6 Chats-list reads | **29 threw `SQLITE_LOCKED`** after the row was already deleted; WAL grew from 49 KB to 544 KB | **0 failures**; WAL 0 bytes; slowest delete 22 ms |
| 50 deletes of chats with ~5 KB of text, each overlapping 10 mixed reads (list, search, open chat, messages, usage, export) | — | **0 failures**, 0 read failures; delete p50 5 ms, p95 6 ms, max 68 ms; WAL 0 bytes; deleted text found 0 times in `app.db` + WAL |
| Checkpoint blocked by a statement outside the repo (same connection) or by a second connection's snapshot | Old code threw, or reported success with `busy = 1` | Delete succeeds; `checkpoint()` reports `false`, then `true` once unblocked |
| App killed while a checkpoint is owed, then relaunched | — | After the kill: WAL 103 KB, deleted text ×4. After launch: WAL **0 bytes**, text found 0 times |
| Long-press delete in Chats; delete from Chat settings; backing out of an empty New chat | — | All work, no alert, list refreshes, settings dismiss to the list, the empty chat is removed |
| Re-run after the review fixes below (same scripts) | — | Race 0/30 and 0/30, stress 0/50 (max 15 ms), blocked checkpoint and kill/relaunch identical to above |

**Adversarial review.** Four independent reviewers (concurrency, security, UI regressions, tests) were cut
off by the plan's usage limit before reporting. What their transcripts and experiments had established was
recovered and re-run:
- **Fixed — a stale retry could end a newer delete's retries.** If the last retry of an earlier delete fired
  while a new delete's checkpoint was waiting, it cancelled the new retry and scheduled none. The new
  delete's text then stayed in the WAL until the next delete or launch. The repo now keeps one retry slot of
  its own, and a stale run can neither cancel nor end it.
- **Fixed — a finished `VACUUM` could run again.** A retry carried its own job, so it could repeat a VACUUM
  that a newer run had already done. Retries now run only what is still owed.
- **Fixed — "Delete all data" could leave API keys behind.** It stopped at the first failing key, and it
  deleted keys after the slower wipe, so closing the app mid-wipe kept them all. See Screens above.
- **Checked and fine.** No path reports a finished checkpoint while the WAL still holds deleted text (other
  connection reading, other connection writing, non-WAL database). `dismissAll()` lands on the tabs.
  Deleting during a streaming reply leaves no text behind at any of five cancel timings. Overlapping
  deletes all resolve into one retry chain. A read slower than the 2 s drain limit delays the delete, and
  reads queued meanwhile, by up to 2 s; the retry then finishes the checkpoint.

**Gate.** Typecheck 0, lint 0, **242/242** tests. The 23 new tests are in `src/lib/db/readGate.test.ts`,
`tests/deleteCheckpoint.test.ts` and `src/lib/security/deleteAllData.test.ts`.
- The new database tests use a real SQLite file in WAL mode. A test-helper option (`stepwise`) runs reads
  the way expo-sqlite does, so the device failure reproduces in Node.
- Each test was run against the code with part of the fix removed:
  - Against the original code, 6 of the first 9 fail.
  - With the gate removed, 2 fail.
  - With `busy` ignored, 1 fails.
  - With the earlier retry bookkeeping restored, the 3 retry tests fail.
- The whole suite also passes with `stepwise` reads in every database test.

**Still open — a limit of Fix 1 (pre-existing; not changed by this fix).** `secure_delete` zeroes deleted
cells and freed pages. When SQLite rebuilds a page, though, it leaves the bytes in the page's unallocated
gap as they were (`rebuildPage`), and those can include an older copy of a row.
- In a randomized workload, a deleted chat's tag was still in `app.db` once, after a successful delete and
  checkpoint, in 3 of 8 seeds. Each time it was in a table page's unallocated gap.
- Separately, a database created before Fix 1 keeps text deleted before the update in its free pages: 895
  copies remained after the launch checkpoint in one run.
- `VACUUM` removed all of it in every run.

Closing this means vacuuming after deletes, debounced or deferred to a quiet moment and best-effort like
the checkpoint, plus a one-time `VACUUM` for databases older than Fix 1. That has a cost proportional to the
database size, so it's left as a decision.

**Not covered.**
- `deleteAll`'s `VACUUM` path and the "Delete all data" flow are tested in Node (a real SQLite file, and
  the flow with injected failures), not on the device; running them there would have wiped the test data.
- An owed `VACUUM` isn't remembered across a relaunch. The launch checkpoint is what empties the WAL, and
  `secure_delete` already zeroes freed pages.
- A Release build was not run.

Evidence: `ckpt-before.json`, `ckpt-after.json`, `ckpt-stress-after.json`, `ckpt-owed.json`,
`ckpt-after2-*.json`, `ckpt-final-race.json`, `ckpt-ui-*.png`, scripts `ckpt-race.js`, `ckpt-stress.js`,
`ckpt-owed.js`, and the fixed files in `ckptfix/`.

## 9. Bottom line

All five fixes hold on the iPhone 18 Pro, verified by on-device behaviour plus controls, with the scope notes
above. The two simulator-reachable leads are confirmed: **v2** is the by-design dev-client exposure (gate it
by keeping real keys off dev-build devices), and **v3** is a genuine, still-open availability bug that is
**worse than the audit recorded**: it could brick the Chats list, not just one chat. **v3 is now fixed and
re-verified on device (§7).** The post-delete checkpoint `SQLITE_LOCKED` found during cleanup is fixed and
re-verified too (§8). Still open: F6 (the Save Password offer on the key field), and the Fix 1 limit in §8.
`secure_delete` alone can leave a fragment of a deleted chat in `app.db` until a `VACUUM`.
