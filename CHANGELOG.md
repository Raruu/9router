# v0.6.5-3 (2026-12-31)

## Features
- **Providers**: added a per-provider Request History image policy: keep all images (default), keep only the newest image, or fit the request to a byte budget by dropping the oldest images while never dropping the newest. This prevents accumulated base64 history from pushing requests over upstream body limits and is configurable on each provider page.
- **Endpoint**: a signed-in dashboard session can now enable or disable the Cloudflare Tunnel from another device. Remote tunnel control still requires same-origin dashboard authentication; local and CLI access are unchanged, and Tailscale/other local-only process routes stay local-only.

# v0.6.5-2 (2026-12-26)

## Features
- **Model catalog**: OpenRouter model fetches now cap reported Max output at a configurable limit (default 131072 / 131K; set 0 to disable). OpenRouter reports generic ceilings such as 943718 for 1M-context models; the cap applies to both the Model Catalog OpenRouter fetch and the live provider catalog, and existing cached OpenRouter values are clamped on read. User-defined catalog rules are unchanged.

## Fixes
- **Endpoint**: the Tunnel URL field and copy button stay visible while the tunnel is checking, reconnecting, loading, or showing an error, instead of disappearing behind the status message.

# v0.6.5-1 (2026-12-24)

Merged upstream v0.6.5 into the fork. This section includes the upstream release notes (v0.6.5) and the fork-side merge work.

## Features
- **Model catalog** refreshes every six hours for supported providers using one available account per provider. If a refresh fails, the last saved list stays available. Live provider facts feed the fork's model catalog resolver as a base input, so user-catalog and OpenRouter rules still override them; raw provider data is cached rather than resolver fallbacks.
- **Models** include Claude Opus and Sonnet 5.6, Gemini Helium, Gemini 4 Carbon and Neon, and GPT-6.3 Astra on OpenAI and GitHub Copilot. Updated pricing, model limits and reasoning levels across providers.
- **Reasoning** now supports Persistent effort for GPT-6.3 Astra in Codex. Claude and Codex replay data is encrypted in SQLite, with recovery rules per provider and endpoint. Custom-node thinking parameters, the thinking classifier and provider thinking overrides keep working alongside the replay stores.
- **Usage** adds `GET /api/usage/keys` for all configured keys, including unused ones. Filter this report and `GET /api/usage/stats` by `keyId`. (thanks @nurhikam, #6229) Reports keep the fork's masked key labels and per-key token/request limits, and never return raw keys.
- **OpenRouter** shows available credits, effective budget and daily free-model requests in Usage. (thanks @rpeyron, #6230)
- **Jina Search** adds web and news search through `jina-reader` on `/v1/search`, with domain, country and language filters. (thanks @nurafandito, #6199)
- **Sign-in** adds PKCE and account eligibility checks for Antigravity. Google AI Ultra users on remote servers can paste a callback URL or authorization code. (thanks @mj10612, #6232)
- **Dashboard** lists healthy connected providers first (thanks @mj10612, #6182) and colors console messages by log level (thanks @minhtan143, #6167). Gemini now appears as Gemini (AI Studio). Provider cards keep the fork's single in-card switch, family chip, row-filling links and model-picker kind filters; console logs keep the fork's category tabs, persisted max-line limit, tail-follow and downloads.

## Fixes
- **Codex** preserves tool namespaces across providers. Thanks @JessenReinhart (#4601) for the original approach, @huutrungle2001 (#4810) for adapting it and testing round trips, and @CaoHoangPhuc (#5378) for identifying the Responses Lite case.
- **Gemini** restores missing tool signatures across turns.
- **ChatGPT** skips unsupported tools to prevent HTTP 400 errors. (thanks @ActiveInsighter, #6164)
- **OpenCode** preserves tool names, arguments, history and allowed choices and filters non-chat models from chat lists. (thanks @Naster17, #6154)
- **Muse Ember 1.1** uses the Responses API on OpenCode Go and supports `max` effort. Claude request translation now respects each model’s output limit. (thanks @professional-ALFIE, #6189, #6208)
- **Reasoning** preserves the upgraded effort level when the model ID already specifies a tier. (thanks @ChownYourLife, #6233)
- **CodeBuddy** uses live model metadata and honors limits for model aliases. (thanks @xyonium, #6169)
- **DeepSeek V4.1** recognizes vision model aliases and keeps tool calls paired with their results. (thanks @anojndr, #6160)
- **Combos** check the capabilities of nested combos before switching models. (thanks @mrnim94, #6213) The fork's context-fit routing, member retries, client-abort handling and System One/Smart Router combos keep their ordering and signals.
- **NVIDIA** prevents empty responses from Nemotron 3.5 Lightning. Updated DeepSeek V4 Pro pricing to reflect off-peak rates. (thanks @v01dgrace, #6179)
- **Usage** records successful image requests once even when token counts are missing, and releases live statistics listeners on disconnect (thanks @ntdat812, #3526).
- **Performance** reduces dashboard rendering work when transparency is disabled (thanks @keicodex, #6153). Model lookups now use a cache to avoid duplicate OpenCode catalog requests. (thanks @SomSamantray, #6216)
- **Security** strips forwarded headers from Cloudflare relay requests, updates Node.js to 22.24.0 for development and Docker, and patches dependencies.
- **Windows tests** close SQLite before removing temporary directories to prevent file lock errors. (thanks @jerviscui, #6207)

# v0.6.3-3 (2026-12-21)

## Fixes
- **Providers**: provider cards in mixed-height grid rows rendered their switch outside the card border — the card link did not fill the grid row while the toggle was anchored to the stretched wrapper. The link now fills the row (`block h-full`) so every card (custom, API-key, OAuth, media) stretches to the tallest card and the switch stays inside.
- **Usage**: streamed requests from OpenAI-compatible custom providers were recorded with an inflated input-token estimate — the usage-less finish chunk got a `JSON.stringify(body).length / 4` estimate (counting base64 images/PDFs as text; a single screenshot could report hundreds of thousands to 2M tokens) that was then max-merged over the provider's real trailing usage chunk, and clients saw the estimate as prompt tokens (jumping their context meter to 100% and triggering auto-compaction). 9Router now keeps estimates out of measured usage, defers estimation until a requested `include_usage` trailer is known missing (emitting one `choices: []` estimated chunk only as a last resort), extracts and forwards usage-only trailers before the content gate so real cache counts survive, never lets an estimate outrank real usage in `mergeUsage`, ignores base64 data URIs in `estimateInputTokens`, and marks estimated counts with `(estimated)` in the done log.

# v0.6.3-2 (2026-12-18)

## Features
- **System One**: add **Create Combo** to Media Providers → System One — the new combo opens the media combo editor (System One label, `/v1/systemone` test example, provider aliases resolved for icons and names), and `/v1/systemone` expands a combo name across its members with fallback or round-robin, gating per-key access on the requested combo name before expansion.
- **Thinking Classifier**: a classifier now selects a single System One model or combo instead of a multi-model fallback list — the picker is single-select and lists System One combos, per-model timeout mode is replaced by one timeout per classifier, and the server expands a combo model across its members (fallback/round-robin), reporting the member that answered as `usedModel`; stored multi-model profiles still route as fallbacks.

## Fixes
- **Providers**: API-key and custom provider cards rendered two switches (the fork's toggle inside the card link plus upstream's outer toggle) and nested a button inside an anchor — the single switch now sits outside the link at the bottom-right, clear of the OpenAI/Anthropic family badge.
- **Combos**: the **Select System One Router Model** picker hid System One combos, a selected combo showed "Not configured" with a broken Configure link, and the Smart Router resolver treated a combo name as an unrecognized router model and fell back to plain ordering. The picker now lists System One combos, the card shows a **Combo** badge when any member is ready (or **Not configured** linking to the combo editor), and `resolveSmartChoice` expands a combo router across its members within one shared 8s timeout.
- **Model picker**: media/System One combos created in Media Providers leaked into every LLM model picker — combos are now filtered by kind (LLM pickers show only LLM/unspecified combos; kind-filtered pickers include that kind's combos only when the caller opts in, as the classifier and Smart Router pickers do).

# v0.6.3-1 (2026-12-15)

Merged upstream v0.6.3 into the fork. This section includes the upstream release notes (v0.6.1–v0.6.3) and the fork-side merge work.

## Features
- **Token Saver**: replace the single custom prompt with named presets that each hold a system prompt and example user/assistant conversations, managed and validated from the dashboard; the active preset's examples are prepended before the original messages across Messages, Responses, Chat Completions, Gemini, Kiro and Command Code request shapes (skipped when a conversation starts with tool output), and legacy single-prompt settings stay compatible.
- **Claude**: add a Compact Model option to the Claude Code CLI setup — compaction requests marked by Claude Code route to that model, the gateway validates it and enforces API key access for both the chat and compact targets, strips the private header before forwarding, and restores the previous Claude settings when the option is cleared.
- **API keys**: add a `note` and an optional expiry to the endpoint key editor (name/note length validation, expired keys answer `401 key_expired`), shown in the key list next to the fork's per-key token/request counters; the fork's pause/resume switch, reset/rotate, per-key limits and `allowedModels` kind picker stay.
- **Cursor**: route AgentService streams through the configured HTTP proxy, support IDE session import on macOS and refresh eligible sessions automatically. Add Grok 4.7, 4.6, 4.5, 4 and 3, plus Grok Composer 2.5 and 2.
- **Codex**: add GPT 6.3 Astra (`gpt-6.3-astra`) and its extended-context variant (`gpt-6.3-astra[1m]`), and update the Codex client version to 0.177.1 for model access.
- **ChatGPT**: add a preview provider (`cgt`) for ChatGPT plans, separate from Codex and ChatGPT Web, with browser sign-in and one automatic retry if authorization fails with `invalid_grant`.
- **Google AI Plan**: show the shared monthly allowance in Usage, including remaining quota and reset times for supported models.
- **OpenDesign Go**: add device-code sign-in alongside API keys and let users enter a Control Key and Workspace ID directly on the quota card.
- **MiniMax (China)**: add `MiniMax-M3.1-Flash`.
- **Google AI Plan**: add the `google-ai-plan` (`gaip`) OAuth provider that serves Gemini 4 and Flash-Lite from a Google AI Ultra allowance through Gemini Interactions — PKCE + OIDC sign-in with a per-sign-in DPoP key bound to the refresh token, Gemini-shaped routing with thought signatures replayed across turns, a billing fence that sends only the plan bearer, Google's 429/403 error matrix, and a dashboard Test that probes the plan quota.
- **OpenCode Go / Zen**: add OpenCode Console sign-in (device code) as a second auth mode next to API keys; tokens refresh through the Console and the access token is used as the inference bearer.
- **MiniMax**: discover models live from the OpenAI and Anthropic model endpoints (cached 10 minutes per connection, static list as fallback), publish them in `/v1/models` with MiniMax's own output limits, and add MiniMax-M4 (1M context, 262144 output) plus M3.1 Flash to the API-key catalogs.
- **TTS**: add Eleven v4 Turbo and Fish Audio Drama 3, and accept the voice from the request body.
- **Dashboard**: liquid-glass restyle across usage, endpoint, provider, combo, quota and CLI tool screens with polished mobile layouts; provider status filter moved into the header; clear button on inputs; new connections prefilled with the next free `<provider> <n>` name; toggle media provider connections from their cards.
- **i18n**: translate the Combos and Token Saver pages (vi, zh-CN, id, th), including placeholders, titles and aria labels.

## Fixes
- **Icons**: fork-only Material Symbols (`view_list`, `picture_as_pdf`, `build`, `videocam`, `toll`, `view_in_ar`, `autorenew`, `filter_alt`, `format_list_bulleted`, …) rendered as raw ligature text — the subset icon font adopted from v0.6.3 was built from upstream's sources before those icons existed. The subset is rebuilt from the merged tree (272 icons, 208 KB), the generator now also picks up icon names in data maps, and a test fails with the missing names when the font goes stale.
- **Dashboard**: the sidebar could jump to the top of the screen with its header clipped off — the ambient `.lg-stage::before` layer extends 10% past the app shell, and an `overflow-hidden` shell is still programmatically scrollable, so a `scrollIntoView`/focus on page content scrolled the whole shell. The dashboard and login shells now use `overflow-clip` (not a scroll container), guarded by a test.
- **Dashboard rendering**: drop the full-screen ambient layer — three viewport-sized `blur(72px)` blobs with `will-change: transform` plus a `soft-light` noise overlay kept the GPU process busy on every page (hundreds of percent, under 10 FPS while moving the mouse) even when idle and with reduced motion/transparency; the static stage gradients remain, the poster-light layer stops animating, and `prefers-reduced-transparency` flattens its blend pass. (thanks @jerviscui, #6095)
- **Dashboard loading**: ship a subset Material Symbols icon font instead of the full 3.8 MB font, defer Google Analytics until the browser is idle, keep provider registry data out of lightweight config imports, import the dashboard layout directly, stop preloading Usage charts on every dashboard page, and skip runtime i18n DOM scanning on English while caching locale files.
- **Usage performance**: simplify topology effects and particle count with reduced-motion support, batch live SSE updates so period tables/charts recompute only when their data changes, share one relative-time clock, and isolate the Quota auto-refresh countdown.
- **Dashboard visuals**: replace the animated landing background with static gradients, remove the navigation backdrop blur, drop the scrim backdrop blur and use a fade for modals, and remove the full-viewport light-theme blend layer.
- **Usage**: sync live topology connections with chat requests — track concurrent requests independently, publish activity separately from batched usage stats, clear a connection as soon as its stream reaches a terminal event without dropping long-running streams, and keep in-flight requests alive with a 15-minute idle timeout.
- **Usage**: keep provider topology nodes and edges visible during live activity updates — persist the node dimensions React Flow reports and force a DOM re-measure for any node still unmeasured after 250 ms. (thanks @minhtan143, #6092)
- **Usage**: sort grouped rows by their displayed totals (cost, tokens, requests, last used) instead of the first detail row, sort the grouping column by its displayed name, and sort the Costs view Input and Output headers by the allocated cost fields. (thanks @kalaso, #6103)
- **Models**: when every active API key is restricted, model tests select a key whose allow list matches the requested model (including the chat context marker), and test errors show under compatible-provider model rows. (thanks @mj10612, #6109)
- **Providers**: count OAuth connections on API Key provider cards for dual-auth providers such as OpenDesign Go and OpenCode Go/Zen so card stats, status filters and toggles match the detail page. (thanks @hafizhlf, #6112)
- **Command Code**: send CLI version 1.96.1 in the `x-command-code-version` identity header so requests pass the upstream version gate. (thanks @shroomgaze, #6107)
- **Codex**: keep queued requests eligible for failover for up to four minutes so an overload after a long wait no longer produces an empty HTTP 200 response.
- **Pricing**: add rates for GPT 6.3 Astra and correct zero-cost estimates for GPT 6.2 Astra and Sol, including the pricing tier above 272K input tokens.
- **Google AI Plan**: handle sign-in callbacks on the server, avoid repeated consent prompts and show authorization errors instead of a success page. An unsupported per-user quota check no longer marks a valid connection as failed.
- **Antigravity**: request a Cloud Code project when an account has none and use the returned project ID to avoid first-use 403 errors.
- **Kimi**: validate and route Moonshot Platform API keys through `api.moonshot.ai` instead of the Kimi Code endpoint, which rejected them with 401.
- **Kiro**: translate OpenAI reasoning effort into a thinking budget for Claude models while preserving explicit Kiro settings and native GPT reasoning options.
- **Ollama**: preserve accented text, CJK characters and emoji when a UTF-8 character spans two streaming chunks.
- **Cursor**: report AgentService authentication errors instead of returning an empty reply.
- **Dashboard**: remove the empty column from CLI tool cards, align sidebar spacing, simplify the total cost display and hide pagination on single-page quota lists.
- **Auth**: release a 429 lock as soon as a fresh usage read shows quota is back (reset or bought outside 9Router), and run Claude/Codex lock probes in the background while another account serves; 401/403 and soft failures keep the lock.
- **Claude**: probe the live OAuth usage endpoint to clear locks reset in claude.ai or Claude Code (at most once per connection every 5 minutes), and clear model locks after the dashboard reset consumes a grant.
- **Token Saver**: keep the Claude Code identity block first on single-block system prompts so OAuth-backed Anthropic nodes stop 429-locking Opus/Sonnet.
- **Codex**: hold the Responses handshake through `response.metadata` so an in-stream overload fails over or returns a real 503 instead of an empty 200; strip regex lookahead/lookbehind from tool schema `pattern` that Codex rejects.
- **Responses**: time out stalled upstream SSE while buffering a JSON reply and return a routable 504 so combos fall back (default 120s, `RESPONSES_JSON_IDLE_TIMEOUT_MS`).
- **OpenRouter**: route TTS through `/api/v1/audio/speech` and return the binary audio with the upstream content type.
- **OpenCode Go**: omit `stop` when forwarding requests to Muse Ember 1.1 Free so the upstream accepts clients that send stop sequences.
- **Headroom**: resolve the pipx venv before probing so extras detection and install target the right Python, and handle paths with spaces.
- **Security**: bump node-forge, dompurify, ws, cross-spawn and minimatch to patched versions.

## Fork merge notes
- **API keys**: kept the fork's per-key token/request limit model (`limitType` none/tokens/requests/either plus `tokenLimit`, `requestLimit`, `usedTokens`, `usedRequests`), the `allowedModels` kind picker and the fork's access allow-list columns/API (`accessRestricted`/`accessAllow`). Adopted upstream's `note` and `expiresAt` (with `401 key_expired`), name/note length validation and the pause/resume, reset and rotate actions. Upstream's USD/tokens-per-period `limit` model (`limitValue`/`limitReset`, `getApiKeyPeriodUsage`, the limit-fields/meter editor components and the `429 quota_exceeded` branch) is intentionally not wired; upstream's endpoint key-editor rewrite is not adopted either.
- **Schema**: `SCHEMA_VERSION` 7 → 8. `apiKeys` gains additive `note` and `expiresAt` columns (auto-synced on boot; the first boot on an existing DB takes the pre-change safety backup). The fork's migration chain 001–005 and full CHANGELOG history are kept; upstream's single-migration chain and trimmed CHANGELOG are not adopted.
- **Usage page**: kept the fork's live SSE snapshot stream, Live pause toggle, manual refresh, latency view/sort and latency-chart model filter, and the breakdown tab inside the chart. Adopted upstream's shared relative-time clock, skeleton loaders, memoized dynamic imports, batched live updates, activity-event topology updates and the grouped-row sorting fix, while preserving the fork's latency-aware grouping and server-computed cost split. Upstream's separate breakdown chart cards are not duplicated.
- **Streams/engine**: kept the fork's `[DONE]` sentinel, abandoned-stream finalization, terminal close, thinking controls, Responses `response.failed` retries and always-unlock policy alongside upstream's `onTerminal` callbacks, Responses JSON idle timeout, custom prompt presets injection and rate-limit lock recovery from live usage.
- **Dashboard**: kept the fork's header search for combos, capacity-adapter edit dialog, single "Add Custom Provider" button and per-kind provider cards; adopted upstream's liquid-glass restyle, mobile layouts, compatible-model row test errors, provider icon/registry changes (including the ChatGPT plan provider) and dependency security bumps.
- **Tests/baselines**: provider, alias and OAuth baselines refreshed for the new providers (`cgt`, `gaip`); full unit suite 5,969 total / 5,924 passed / 17 known failures / 27 pending / 1 todo, regression gate clean.

# v0.5.131-3 (2026-12-10)

## Fixes
- **Dashboard**: the model picker crashed with `ReferenceError: applyQoderModelNames is not defined` — the v0.5.131 merge moved the helper into `selectableModels.js` and dropped the modal's import while the fork's call site stayed. `/dashboard/endpoint` mounts the picker on load, so the whole page failed; the combo, CLI-tool and thinking-classifier pickers failed when opened.

# v0.5.131-2 (2026-12-10)

## Fixes
- **Stream**: every OpenAI-format stream now ends with `data: [DONE]`. An `openai → openai` stream consumed the upstream sentinel and sent none of its own, so a strict reader (Cline, the OpenAI SDK) saw a truncated turn and hung up — the requests that printed a `▶ POST` line with no outcome. The sentinel is scoped to the client's format, so Gemini/Claude clients still get a plain close.
- **Stream**: a stream that is interrupted — client hang-up, stall watchdog, mid-stream reset — is now finalized and logged as `📊 DONE … ABORTED (<reason>)` instead of leaving a bare `▶ POST`. Its request-detail row is marked `cancelled` instead of a `success` placeholder stuck at "[Streaming in progress...]".
- **Usage**: an interrupted stream now records the partial turn — the upstream usage trailer when one arrived, otherwise an estimate from the forwarded text — so the request appears in Usage and is billed instead of vanishing.
- **Stream**: the response now ends at the terminal frame, cancelling the upstream fetch instead of draining a body a keep-alive gateway may hold open after `[DONE]`.

# v0.5.131-1 (2026-12-10)

Merged upstream v0.5.131 into the fork. This section includes the full upstream
release notes and the fork-side merge work.


## Features
- **Claude**: ride the Claude Code TLS wire to first-party Anthropic — replay the captured ClientHello and handshake through wreq-js and write request headers in Claude Code's order and casing, falling back to the native path while wreq-js loads or when a TLS-inspecting proxy makes the handshake fail; bump wreq-js to 3.3.0 and reinstall a runtime copy below the declared floor instead of importing it.
- **xAI**: add Grok speech synthesis and file transcription.
- **Search**: add the Desearch web search provider.

## Fixes
- **Claude**: keep signed thinking across turns and signature format changes — recognise the CAIS/CAQS envelope, stop dropping signed-but-textless blocks Anthropic accepts, remember signatures issued through the gateway so a future format replays without a code change, keep signed thinking server-side for clients that only receive reasoning text, and resend once without restored blocks when Anthropic rejects them.
- **OpenDesign Go**: lift the chat-lane reasoning alias so `delta.reasoning` reaches OpenAI-shaped clients as thinking, matching the Responses lane.
- **Codex**: strip the unsupported `uniqueItems` tool schema keyword on dispatch; return image token usage in JSON, the final streaming done event and binary response headers.
- **Muse Web**: seed `__Host-` cookies host-only so Chrome stops rejecting the whole `addCookies()` batch with "Invalid cookie fields".
- **Mistral**: route Vibe-scoped keys through `metadata.call_source = "vibe_code"` so requests bill against `vibe_budget` instead of failing with HTTP 402 once `api_budget` is exhausted.
- **Tailscale**: probe the daemon with `execFileSync` so pgrep no longer matches its own `/bin/sh` wrapper on dash systems, restoring Enable and the watchdog.
- **TTS**: fall back to `ttsConfig.models` and forward the body voice for config-driven providers such as Fish Audio, and clear the unavailable account state after a successful speech request.
- **STT**: use the Gemini Live `BidiGenerateContent` wire protocol for audio uploads — stream PCM as `realtimeInput.audio`, wait for the `setupComplete` ack, close with `audioStreamEnd`, and register `gemini-3.5-transcribe-live` with TEXT response modality.
- **HuggingFace**: send fal's own JSON through the Inference Providers router for `fal-ai` paths while self-hosted endpoints keep the legacy `{ inputs }` payload and binary reply.
- **Kiro**: send `TokenType` in catalog refresh for API-key and external-IdP credentials so the live catalog populates instead of falling back to the static one.
- **Capabilities**: GLM-5.4 accepts image, video and document input; honor the capabilities a user declares for a custom model by reading the `customModels` kv scope server-side and applying only explicit booleans.
- **Models**: show registered custom models in typed pickers by filtering the catalog and registrations by the requested kind before deduplicating.
- **Fallback**: back off on provider quota wording the rules table missed — `rate_limit_exceeded`, tokens/requests per minute and "exceeded your current quota" now lock the model and skip the throttled member instead of retrying it for the whole quota window.
- **Proxy**: cap keep-alive and replay stale sockets on the proxy dispatcher.

## Fork merge notes
- **Providers**: kept the per-key **Always unlock** policy (no automatic cooldowns, Combo Retries backoff preserved, manual locks still honored) and the Responses `response.failed`/`error` stream retry handling.
- **Thinking controls**: kept the Chat-Completions-only `thinkingParam` and the Responses `reasoning:{effort,summary:"auto"}` nesting alongside upstream's signed-thinking retention.
- **Capabilities**: merged upstream's declared-caps reader into the fork's resolver, so a custom model's ticked boxes only ever turn a capability on, and the fork's context-window percentage and output-clamp rules still apply. The catalog resolver now follows the same rule for custom rows.
- **Images**: binary image replies keep the fork's magic-byte Content-Type and gain upstream's per-adapter headers (Codex image token usage).
- **Custom nodes**: kept per-kind STT/TTS/image endpoints (`kindBaseUrls`) and the compatible-node pickers, with upstream's typed custom-model registration filtering.
- **Claude**: adopted the [CC] TLS wire via wreq-js 3.3.0, the account identity cache and the signed-thinking store.
- **Baselines/tests**: provider, alias (now including `desearch`) and OAuth snapshots verify byte-for-byte; the full suite is 5,755 passed, 17 known failures, 27 pending and 1 todo.

# v0.5.128-1 (2026-12-07)

Merged upstream v0.5.128 into the fork. This section includes the full upstream
release notes and the fork-side merge work.
## Features
- **RTK**: add pytest and `go test -json` filters that keep failures verbatim (whole FAILURES/ERRORS section, every line of a failed test, package and build errors) while dropping passing output; normalize ANSI/OSC, carriage-return redraws and trailing blanks upstream-style, and exempt Read/read_file/view results so a later Edit still matches the bytes on disk.
- **Dashboard**: add Reconnect to an OAuth connection — rerun the provider login and write the new tokens onto the same row, keeping id, name, priority, settings and clearing stale errors and locks.
- **OpenCode Go**: register `jev-1.14` as a System One model and route `/v1/systemone` through the Go lane.

## Fixes
- **Claude**: keep one device and account uuid per connection — the uuid read from the OAuth profile, cached 12 hours — so a token refresh no longer looks like a new machine, and UA, entrypoint and billing stay identical.
- **Claude**: add the Claude Code identity line for other clients, keep native tool names unsuffixed, and close empty tool calls with `"{}"`.
- **Claude**: drop what Anthropic 400s on — forced `tool_choice` with thinking, `top_k`, invalid `top_p` — falling back to `auto` where thinking cannot be disabled.
- **Claude**: advertise 2.1.337 and its measured betas, keep `Accept: application/json` while streaming, and lock a unified 429 only for its real reset window.
- **Pricing**: bill Claude at its published rates (Sonnet 5.5 cache reads, Fable 5.1, Opus 5/4.8/4.7, Mythos 5.x), bill 1-hour cache writes at 2x input, apply the long-context tier, and keep models.dev costs in the daily catalog sync.
- **Command Code**: seed `zai-org/GLM-5.4` so `/api/models` and the Combo selector list it, and advertise the enforced 200K output cap instead of 384K on the generic fallback.
- **NVIDIA NIM**: coerce string-typed numeric schema constraints so tools no longer return an empty completion, drop `thinking` for minimax, and add `minimax-m3.1-flash` with the OpenAI thinking format.
- **Antigravity**: mirror native request identity (`trajectory_id`, step labels, Claude tool-result turns), bound upstream 429 re-sends and answer an identical refused body locally, preserve inline text attachments with their charset, restore persisted Gemini tool signatures, and strip Claude Code/Codex/ZCode identity lines that trigger fake 429s.
- **Codex**: hold the Responses handshake so a startup overload can rotate accounts before the stream is committed, and probe the usage endpoint to clear locks reset outside 9Router.
- **Kiro**: treat `auto` as vision-capable, resolve provider aliases in the capacity adapter, and catch network/parse errors in `refreshKiroToken` instead of returning an empty 500.
- **Gemini**: walk schema nodes and property maps separately so a parameter named `required`, `items` or `properties` is no longer dropped, and keep only fields the proto defines.
- **Stream**: exempt Ollama's native NDJSON streaming from the non-SSE guard, so `ollama.com/api/chat` streams again while HTML error pages stay blocked.
- **TLS**: default to `X25519:P-256:P-384` so networks that reset the PQ-hybrid ClientHello still connect; `NINEROUTER_TLS_ECDH_CURVE` still wins.
- **Azure**: add opt-in deployment pools — publish every active deployment in `/v1/models` and route a request to the connection that serves it.
- **CodeBuddy**: emit exactly one `[DONE]` and normalize finish reasons without inventing success after an upstream error.
- **MiniMax**: configure the response-header timeout for both Code regions and surface a connect timeout as a timeout, not a client abort.
- **Models**: publish context and output limits for custom catalog gateways, recognize hyphenated GLM ids, and bump the catalog schema so the next sync repopulates them.
- **Quota**: classify unreported Ollama Cloud limits as unknown, exclude them from bulk enable/disable, and keep undated accounts in order when sorting by reset time.
- **Search**: let the deployment-configured SearXNG endpoint (loopback or private network) pass the SSRF guard while client-supplied URLs and redirects stay re-validated.
- **Web Fetch**: move Firecrawl scraping to v2 and reject the unsupported plain-text format locally.
- **Zed**: require the PKCS#1 v1.5 fallback to yield 16+ printable ASCII characters, so random bytes are no longer accepted as an access token.
- **CLI**: default Claude Code Sonnet to `claude-sonnet-5-5` ahead of the 4.5 retirement.
- **Dashboard**: persist the chosen language in the browser and fall back to the cookie, then English.
- **Build**: re-export `getCodexUsage` so the CLI build resolves the import used by Codex quota recovery.

## Fork merge notes
- **Providers**: kept the per-key **Always unlock** policy. It still suppresses automatic cooldowns/model locks while carrying the capped failure cooldown through Combo Retries; explicit manual locks still apply.
- **Responses API**: kept the custom-provider stream-error handling that turns HTTP 200 `response.failed`/`error` events into real errors and lets Combo Retries apply their configured backoff. Non-streaming 200 error bodies also fail normally.
- **Thinking controls**: kept the Chat-Completions-only `thinkingParam` setting and the Responses `reasoning:{effort,summary:"auto"}` nesting.
- **Model selection**: kept Cline/ClinePass on the configured catalog, the typed custom-model fields, and upstream `upstreamModelId` persistence.
- **Claude identity**: adopted upstream Claude Code 2.1.337, its measured beta flags, native tool-name handling and header shaping; the CLI identity fallback is aligned to 2.1.337.
- **Pricing**: retained the fork's Model Catalog precedence and “Enforce catalog pricing” behavior while adopting upstream long-context rates, 1-hour cache-write billing and models.dev catalog prices.
- **Baselines/tests**: regenerated the provider baseline for the new Claude identity; the full suite is 5,654 passed, 17 known failures, 27 pending and 1 todo.

# v0.5.123-2 (2026-11-29)

## Features
- **Providers**: add a per-key **Always unlock** toggle. Enabling it clears existing automatic locks and suppresses new `modelLock_*` / `rateLimitedUntil` / `testStatus: unavailable` cooldowns while still recording the last error for diagnostics. Combo Retries keeps its configured backoff (the capped failure cooldown is carried in the retry signal), and explicit manual locks still apply.

## Fixes
- **Combo / Responses API**: custom OpenAI-compatible providers using the Responses API return rate limits as `response.failed`/`error` events after HTTP 200. These are now surfaced as client error frames instead of `[Error]` assistant text, and same-member Combo Retries now applies the configured backoff. Non-streaming 200 Responses error bodies fail normally as well.

# v0.5.123-1 (2026-11-23)

Merged upstream v0.5.123 into the fork. This section includes the full upstream
release notes and the fork-side merge work.
## Features
- **Antigravity**: add Gemini 4 Hydrogen in low/medium/high/xhigh tiers plus a bare alias resolving to high, and track the tiers in the usage quota list; run CONTINUATION hops so a `max_tokens` above 64K can reach 1M output in one turn. Hydrogen is the only Gemini 4 model with an xhigh thinking level, so `xhigh` is advertised for Hydrogen only and downgrades to `high` on Carbon/Argon.
- **Antigravity**: lead every generation request with the official 2.33.0 agent identity inside `systemInstruction`, keeping the client's own prompt after it and skipping the block when the prompt already carries it, so AG MITM traffic is not duplicated.
- **Kiro**: fall back to CreateResponse (`/v1/responses`) when `/generateAssistantResponse` answers 429 `USER_REQUEST_RATE_EXCEEDED` — conversation state, tool results, images, tool specs and thinking config are converted, and both streaming and non-streaming clients keep working (`NINEROUTER_KIRO_CREATE_RESPONSE=auto|always|off`). The bearer token only follows the connection region when it is a Kiro-served runtime region.
- **OpenDesign Go / DeepRelay**: add OpenDesign Go (OpenAI, Anthropic and Responses lanes over one `sk-amr` key, credits parsed as BigInt, quota read through a control key that is stripped from API responses) and DeepRelay (wallet balance, hourly burn rate and best-effort spend history) with quota tracking; Synthetic quota now also reports the subscription, hourly search and weekly pool from `/v2/quotas`.
- **Codex**: add GPT 6.2 Sol and Astra with their `[1m]` variants.
- **ElevenLabs**: offer the current TTS models (v4, v4_turbo, flash v2/v2.5, multilingual v2, v3) and `scribe_v3` for STT, load the TTS list live from `/v1/models` with a 24h per-key cache, honor the OpenAI-style `voice` field, and pass `response_format`, `language`, `voice_settings`, `seed`, text normalization and pronunciation dictionaries through. ElevenLabs 400/404/422 answers stay request-scoped instead of locking the account.
- **NVIDIA NIM**: register the 8 live embedding models and support `input_type` (`query`/`passage`) for the asymmetric ones, with a dashboard select rendered only for models that declare it.
- **Token Saver**: add the REA allow prompt toggle — strips the built-in security-policy paragraphs from CLI system prompts and appends shared REA guidance for every wire format (claude/openai/responses/gemini/kiro); fail-open, idempotent and off by default.

## Fixes
- **Kiro**: identify as Kiro IDE 1.4.154 on inference, token refresh, model catalog, usage, profile lookup and API-key validation — Kiro's client-version gate rejected the old `kiro-ide/1.0.0` / `KiroIDE-0.10.32` identities with "This version of Kiro is no longer supported" (#5613). All callers now share one identity builder, so they cannot drift apart again.
- **Antigravity**: correct the model ids and thinking tiers — Carbon, Argon and Hydrogen default to high and Claude 5.5 to medium, Sonnet/Opus 5.5 gain their `max` tiers, the Gemini 4 Neon family is added, and quota lookups, MITM slots and CLI menus follow the new ids.
- **Antigravity**: align the client identity with the live Hub (2.33.0) and keep the incoming User-Agent shape, so `antigravity/hub/<version>` keeps its `hub/` segment and platform suffix; streaming calls carry `Accept: text/event-stream` again.
- **Antigravity**: stop the fake 429s — remove the seven Hermes Agent prompt lines and rewrite the OpenClaw header that make the backend answer a request-scoped 429 with quota available, classify a bare 429 as a request-scoped 400 instead of quota exhaustion, read upstream error bodies once on the DNS-bypass path, and retry a refused prompt with its system text moved into the first user turn.
- **Antigravity**: resolve the dashboard model list from the per-account `v1internal:fetchAvailableModels` catalog with the Hub fingerprint headers, falling back to the static registry rows.
- **Cloudflare AI**: drop the Workers AI models retired on 2026-11-20 (HTTP 410) plus the ids that never existed in the live catalog, and add the recommended replacements (`deepseek-v4.1-flash-1017`, `gemma-4-26b-a4b-it`, `qwen3.8-27b`, `glm-5.3`, `gpt-oss-120b/20b`, `llama-4-scout-17b-16e-instruct`); add the `clef`, `clef-omni` and `clairic` System One models with a custom `upstreamModelId`.
- **System One**: unwrap Cloudflare's `result` envelope so answers reach clients and usage is recorded for Cloudflare models.
- **Translator**: strip the per-turn `x-anthropic-billing-header` line from system text before it is merged into the cached Claude prompt, so a session's prompt cache is no longer split in two (#5739).
- **Alibaba Token Plan**: add claude/openai transports for `alitp-intl` and `qwencloud` to skip translation, handle the cache accounting pattern in `mergeUsage`, canonicalize usage in `formatDoneLine`, and add 10 models (`qwen4-max`, `glm-5.3`, the deepseek variants) with provider-specific capabilities.
- **NVIDIA NIM**: advertise tools and the 1M window for hosted Nemotron 3 Ultra, which accepts a 1M prompt and completes tool-calling rounds.
- **Kimi**: recognize the `k3.1-pro` and `k3.1-pro-highspeed` Code ids with the K3.1 Pro profile (1,048,576 context, 131,072 output, thinking, vision and video input).
- **Mistral**: emit a string `text_delta` for array content chunks and route thinking parts to `thinking_delta`, so Claude-format clients stop receiving arrays and leaked reasoning; advertise the 1M window for the native Large 4 ids.
- **OpenCode Go**: send `x-opencode-session` on the key-validation probe, derived from the key with SHA-256 and never logged, so wrong keys no longer look valid.
- **Qoder**: sign image uploads over the ASCII multipart length while the body-integrity headers keep describing the binary body, so uploads no longer return 403.
- **Models**: strip a trailing thinking-level override like `(max)` from combo seats before the capability lookup, and add the missing OpenCode free models with a live resolver for their catalog windows.
- **Usage**: format billion and trillion token counts with K/M/B/T units and boundary promotion, so labels no longer overflow the chart axis (#5670).
- **Proxy Pools**: upload the Cloudflare worker as a hand-built multipart body with an explicit boundary and Content-Type, instead of a `FormData` the patched fetch serialized as `[object FormData]` (415); add the missing id on the status filter select.
- **CLI Tools**: configure Pi model input, reasoning and thinking-level maps from `/api/models` caps while leaving unsupported levels unset; offer commandcode and claude live catalogs in the Combo and CLI-tool pickers from one shared provider list.
- **i18n**: translate the leftover Vietnamese quota labels, status messages and auth hints to English.

## Fork merge notes
- **Thinking parameter**: kept the Chat-Completions-only `thinkingParam` provider setting and the Responses `reasoning:{effort,summary:"auto"}` nesting from v0.5.119-2. Responses- and Anthropic-compatible nodes still reject the setting.
- **Combo picker**: Cline/ClinePass stay on the configured list (`modelSelectCatalog.js`) to avoid the account-wide catalog; the CLI-tool cards keep upstream's shared live list. Claude and CommandCode live catalogs are added to both paths.
- **Custom models**: upstream `upstreamModelId` is persisted alongside the fork's type/catalog/native-edit fields, and `/api/models` publishes both `thinkingLevels` and `thinking_levels`.
- **Engine**: kept fork abort-aware retries, per-connection Antigravity admission, custom-header `providerOverrides`, `kindBaseUrls`, and the opt-in Codex native image-edit path. The upstream Antigravity prompt-retry skips the admission breaker because a bare RESOURCE_EXHAUSTED is request-scoped.
- **Toolchain**: adopted Next 16.4.6, node-forge 1.4.3 and Vitest 4.1.12; CLI identities stay Claude Code 2.1.323 and Codex 0.169.0.
- **Baselines**: regenerated the provider and alias snapshots; the full suite is 5,488 passed, 17 known failures, 27 pending and 1 todo.

# v0.5.119-2 (2026-11-15)

Merged the custom-provider thinking-parameter work into labor.

## Features
- **Providers**: OpenAI-compatible Chat Completions nodes expose a Thinking parameter setting — Default (unchanged), `reasoning_effort` (top-level), or `reasoning.effort` (nested). It is stored on the provider node, copied to its connections, and hidden/cleared for Responses- and Anthropic-compatible nodes.

## Fixes
- **Responses API**: custom `apiType: "responses"` nodes now send effort as `reasoning:{effort,summary:"auto"}` and drop the Chat-only top-level `reasoning_effort`, so strict upstreams no longer reject it with 400. Existing `reasoning.summary`/`mode` is preserved. Ported from decolua/9router#5669.

# v0.5.119-1 (2026-11-13)

Merged upstream v0.5.119 into the fork. This section includes the full upstream
release notes and the fork-side merge work.
## Features
- **Synthetic**: add Synthetic (`syn`) — OpenAI-compatible upstream on `api.synthetic.new` with the always-on `hf:` models as a static fallback, model passthrough, live model discovery, and a usage tracker reading `GET /v2/quotas`
- **Claude**: add Claude Fable 5.2 ($8/$40) as the Fable flagship and `claude-haiku-5-5` ($0.10/$0.50, 1M/128K); the advertised Claude Code version now auto-tracks the latest npm release (floor 2.1.323, pin with `CLAUDE_CLI_VERSION`), and the dashboard lists live models through the OAuth bearer
- **Antigravity**: add Gemini 4 Carbon in low/medium/high tiers plus a bare alias resolving to medium, and track the tiers in the usage quota list
- **CommandCode**: add `google/gemini-4-carbon` and `claude-fable-5-2`, and resolve the model list from the CLI's live catalog (`GET /provider/v1/models?view=client`) in the dashboard and `GET /v1/models`
- **ClinePass**: add a quota tracker mapping the five-hour/weekly/monthly plan windows into the usage-limits dashboard
- **Proxy Pools**: All/Enabled/Disabled status filter and Shift+click range selection; bulk actions and Select All now target only visible rows
- **Models**: `/v1/models` publishes `thinking_levels`, and opencode settings derive the effort variants from the same source
- **CLI identities**: advertise the latest Claude Code (`2.1.323`, live npm lookup with a `CLAUDE_CLI_VERSION` pin) and Codex CLI (`0.169.0`) builds.

## Fixes
- **Transport**: keep undici on 7.30.2 — undici 8 requires Node 22.19+, so 0.5.116 crashed every outbound `fetch` on older runtimes (`createZstdDecompress.bind` is undefined below Node 22.15). 7.30.2 carries the same security fixes and the stale-socket/happy-eyeballs transport work.
- **Node floor**: declare `engines.node >= 20.18.1` in both packages (the root manifest had none, the CLI claimed `>=18`).
- **SenseNova**: add `sensenova-intl` provider on `token.sensenova.ai` for international keys (the `.cn` host returns 401 Forbidden for them)
- **Claude**: retire Fable 5.1 from the claude, GitHub Copilot and OpenCode Zen catalogs now that 5.2 replaces it; the capabilities and pricing rows stay so an existing `claude-fable-5-1` config still translates and bills correctly
- **Claude**: rename `tool_reference` blocks when cloaking tools, so tool search stays enabled instead of 400-ing and resending every definition each turn
- **Pricing**: bill gemini-4 models at their real rate ($2/$10 instead of the generic `gemini-*` $0.50/$3.00) across commandcode, antigravity and vertex ids
- **Stream**: emit a single framed `[DONE]` sentinel in passthrough streams instead of `data: [DONE]data: [DONE]` (strict SSE clients errored out)
- **OpenCode**: keep the selected Proxy Pool on the wreq-js transport, with the session cache keyed by proxy so rotation takes effect; retry the free-lane "overloaded" 429 with backoff and drop rejected session ids
- **Qoder**: keep catalog entries marked `enable:false` (still usable in the IDE) and sync upstream display names
- **Codex Image**: send GPT Image edits to the native `images/edits` endpoint when a custom model opts in, and fall back to `gpt-5.6-terra` when the account rejects `gpt-6-sol` before it locks the model
- **Codex**: advertise Codex CLI 0.169.0 (upstream shipped 0.167.1) — the backend rejects `0.159.0` identities with 400
- **STT**: build multipart bodies with undici's `FormData` so fetch serializes the file and model fields instead of sending `[object FormData]`
- **Muse Web**: accept Cookie-Editor JSON exports for credentials, normalized on read
- **Fal**: validate new API keys through the model catalog instead of failing with "Provider validation not supported"
- **NVIDIA NIM**: strip the params NIM 400s on, enable `dropClientMetadata`, cap the connect timeout, add the current catalogue, and cool down degraded clusters for 15m
- **Compatibility**: advertise zstd only when the runtime can decode it (Node < 22.15 returns raw compressed bytes)
- **Translator**: always emit `tool_result.is_error` for the Zed Anthropic wire, which 400s without it
- **Translator**: show SearXNG in the combo Web Search model picker by deriving the no-auth list from the full registry
- **Antigravity**: drop `~optional` from tool schemas (400 Unknown name)
- **Quota**: catch a Claude reset missed between auto-ping ticks and retry it after the failure cooldown
- **Routing**: route bare `claude-*` ids to Claude OAuth when no anthropic connection is active
- **Usage**: display Claude `output_tokens` in request details instead of 0
- **Synthetic**: validate keys through `/v2/quotas` (the public `/openai/v1/models` answers 200 for any Bearer value, so a revoked key was stored as valid) and route the Test button through `validateUrl` instead of answering "Provider test not supported"
- **Xiaomi Token Plan**: replace the retired catalog (`mimo-v2.5-pro/flash`, `mimo-v2-pro`, `mimo-v2-omni`, `mimo-v2-tts` and the `mimo-v2.5-pro-claude` alias) with `mimo-v2.6-pro`, `mimo-v2.6-flash`, `mimo-v2.5-asr` and the three TTS variants, whose ids resolve upstream
- **Usage**: show usage for a MiniMax Code desktop lease connection (`authType: "mcode-lease"`) in Provider Limits and the usage route, and forward `authType` through the dispatch so lease mode is detected instead of answering "Usage API not implemented"
- **Dashboard**: replace the custom model capability toggle with an explicit Model type selector (Chat / LLM by default) — enabling Speech to text no longer flips a chat model to STT and drops it from Available Models (#5602)
- **UI**: link explicit input ids to their labels
- **Providers**: keep per-provider custom header overrides when converting a compatible node between OpenAI- and Anthropic-compatible types — the conversion now migrates the `providerOverrides` settings bucket along with models, combos and usage.

## Fork merge notes
- **Codex native image edits stay opt-in per custom model.** Upstream made reference-image requests use the native `images/edits` endpoint by default; the fork keeps that path behind the per-model `nativeImageEdit` flag while taking upstream's output-control gating and `gpt-5.6-terra` fallback.
- **Transport**: `undici ^7.30.2` and `engines.node >=20.18.1` are taken from upstream (the fork was on undici 8.12.3); the fork's multipart `FormData` normalization is retained.
- **Custom model UI**: the fork's richer Edit Custom Model dialog (catalog pattern picker, explicit service type, image native-edit toggle, typed test call) is kept; upstream's smaller model-type change is already covered.
- **Qoder**: upstream display-name syncing is kept, and the fork's import dialog now strips `qoder/`/`qoder-cn/` prefixes and saves the live display name.
- **Catalogs**: live Claude and CommandCode model lists are adopted on the provider page; providers/alias baselines and URL-header snapshots were regenerated for the merged registry and CLI identities.
- **Versioning**: upstream's root manifest still said `0.5.116` while its CLI said `0.5.119`; this fork release sets both packages to `0.5.119-1`.

# v0.5.116-5 (2026-11-11)

## Fixes
- **Combo**: a cancelled request now stops the whole retry chain. The client's
  `request.signal` (which Next aborts on socket close as well as on explicit
  cancel) is threaded through combos, fusion and the core, so no further
  member, account, same-member retry, backoff/cooldown wait, empty-stream peek
  or fusion judge runs after the client is gone; the in-flight upstream fetch
  is aborted too and the request unwinds with 499 without writing an
  account/model lock.
- **Streaming**: empty tool-call deltas (all-null or index-only placeholders)
  are dropped before id assignment, so clients no longer receive a phantom
  tool call before the real one; id-only, name-only, argument fragments,
  custom tools and provider extensions are preserved (decolua/9router#5349,
  fixes #5345).
- **Image**: `?response_format=binary` now labels raw image bytes with the
  Content-Type sniffed from their magic bytes (PNG/JPEG/GIF/WebP/BMP) and
  names the download accordingly. `output_format` is only a fallback for
  unrecognized bytes, so providers that ignore the requested format (Cloudflare
  FLUX, Leonardo) no longer return JPEG labelled `image/png`
  (decolua/9router#5372, fixes #5363).

# v0.5.116-4 (2026-11-10)

## Features
- **Antigravity**: per-connection admission control, ported from
  luqman-v1/9router-go#1008. Each connection admits at most 3 concurrent
  upstream calls; repeated 403/429 failures widen a jittered exponential
  backoff (2s → 4s → 8s … capped at 60s), and 3 consecutive failures open a
  per-connection circuit breaker for 30s followed by exactly one half-open
  probe. A `403 TOS_VIOLATION` bypasses backoff and breaker (permanent, never
  worth retrying). Over-limit/breaker refusals return 429/503 locally and
  rotate to the next account without writing an account/model lock. State is
  bounded (10k connections, LRU eviction) and is cleared on connection delete
  and OAuth re-authentication.

# v0.5.116-3 (2026-11-09)

## Features
- **Custom Models**: custom image models can opt into "Use native image edit
  endpoint" from the Edit Custom Model dialog (off by default). Codex then
  sends reference-image edits to its native `images/edits` endpoint when the
  requested output controls fit; custom compatible nodes send only the native
  multipart shape instead of trying other dialects.

## Fixes
- **Image**: `/v1/images/edits` now works beyond OpenAI-shaped providers.
  Gemini/Antigravity, Cloudflare (JSON and `flux-2-dev` multipart) and
  HuggingFace reuse their source-image generation path; OpenRouter uses its
  Image API `input_references`; custom nodes try multipart → JSON edits → JSON
  img2img and only advance on format-class errors. Cloudflare multipart bodies
  now carry the source image and mask instead of dropping them.
- **Dashboard**: the Edit Custom Model dialog opens for every custom model
  again — the new image-edit flag was referenced in the row callback without
  being read from the row, throwing a ReferenceError before the dialog could
  open.
- **Transport**: multipart uploads (image edits, STT, …) reached upstreams
  without their file because the patched global fetch handed Node's global
  `FormData` to npm-undici's fetch, which serialized it as `text/plain`
  `[object FormData]`. Bodies are now rebuilt with undici's `FormData` inside
  `proxyAwareFetch`, and a regression test asserts the file bytes arrive.

# v0.5.116-2 (2026-11-09)

## Features
- **Image**: add `POST /v1/images/edits` for OpenAI-shaped providers and custom
  compatible nodes. Multipart `image`/`image[]` (up to 10 files, 25 MB each),
  optional `mask`, and `n`/`size`/`quality`/`background`/`input_fidelity`; the
  same API-key and combo rules as generations apply. Async edit jobs are polled
  and returned as JSON or raw bytes (`?response_format=binary`).
- **Providers**: the async image-job poll timeout is configurable per provider
  (Providers → Timeouts → "Image job", seconds, default 300 s) or globally with
  `IMAGE_JOB_TIMEOUT_MS`.

## Fixes
- **Image**: custom compatible nodes and the built-in SenseNova provider no
  longer return the upstream `image.generation.job` handle as if it were the
  generated image. The gateway polls the status endpoint (2 s → ×1.5 → 10 s
  backoff, 300 s cap), normalizes `data[].url`/`b64_json`, supports binary
  output, surfaces upstream job errors, and fails fast with the attempted URL
  when the upstream exposes no status endpoint.

# v0.5.116-1 (2026-11-08)

Merged upstream v0.5.116 into the fork. This section includes the full upstream
release notes and the fork-side merge work.

## Features
- **CommandCode**: align data bridge with official CLI v1.88.5 and add credential auto-import
- **Antigravity**: track and display a separate Gemini 4 Argon weekly/session quota
- **Codex Image**: add GPT Image 2.6 models (`gpt-image-2.6-flare`, `gpt-image-2.6-sunburst`)
- **SenseNova**: add `sensenova-6.8-flash` and `glm-5.3`

## Fixes
- **Transport**: claude provider survives DPI-shaped networks (happy-eyeballs, undici 8, configurable TLS curve)
- **Lazy Runtime**: fix lost named exports when loading CJS deps from the runtime dir
- **OpenCode Go**: send Claude reasoning on the Messages transport
- **Codex Image**: use native OAuth image generation safely
- **Thinking**: keep thinking config on OpenAI tool-result turns (#5171)
- **OpenCode Free**: alias "terminal" tool names the free tier 429-rejects (#5319)
- **TTS**: list public voices without dashboard self-fetch auth (#1551)
- **Translator**: retain Claude cache markers for DashScope targets (#2069)
- **CLI**: launcher startup ~2.5x faster via PID-file process handling
- **Gemini**: send concrete MIME for remote images instead of `image/*`
- **Translator**: keep all Gemini tool results and follow-up parts (#2393)
- **Codex Image**: drop `reasoning.effort` on tool requests, surface real upstream errors
- **CLI**: ship `deepseek-pow-hash.js` next to the PoW worker (#5460)
- **Web Fetch**: forward the selected output format to Jina and Tavily (#2239)
- **Kiro**: stop splicing unserved regions into service hostnames; add `KIRO_INTEGRITY_GATE=off`
- **Thinking**: preserve explicit DeepSeek thinking budgets on compat nodes (#5108)
- **Tray**: report a tray that never started instead of claiming success
- **Fetch**: stop reusing dead keep-alive sockets silently dropped by upstream edges
- **CodeBuddy**: preserve client system prompts and sanitize CLI agent identity (intl WAF)
- **OpenCode Go**: use current inference endpoints (`/zen/go/v1` retired)
- **CLI Tools**: Add All Active Models now includes no-auth, alias and custom models (#5449)
- **Runtime**: pass `--global=false` so npm hooks can't create stray global installs (#5443)
- **Dedupe**: drop `tool_reference` blocks naming tools stripped by MCP dedupe (z.ai 400)

## Fork merge notes
- `package.json` / `cli/package.json` stay on the fork version (`0.5.116-1`)
  and keep the fork's `@raruu/9router` name. Upstream's `undici ^8.12.3` bump is
  taken (node_modules refreshed locally; the lock is gitignored).
- `thinkingUnified` passes both the fork's clamp-aware `effectiveCfg`
  (`thinkingEnforce` opt-out) and upstream's new `budgetPassthrough` flag, so
  DeepSeek budgets survive on compat nodes while the fork's enforce block and
  precedence are untouched.
- `codebuddy-intl` keeps the fork's ordered-system-prompt implementation from
  #5342/#5217 (multi-system preservation, >2000-char neutralization, extra agent
  markers, `max_completion_tokens` rename, session-id forwarding) and adopts
  upstream's official-client fallback `"You are CodeBuddy Code."` when no
  system prompt is supplied.
- `build-cli.js` exports and runs both the fork's `.build-home` scrub + pre-pack
  leak check and upstream's DeepSeek PoW copy/assert; the build-artifacts test
  carries both suites.
- **Security**: the new `/api/oauth/commandcode/auto-import` route reads
  `~/.commandcode/auth.json` and returns the API key, so it now joins the
  cursor/kiro/zed auto-import routes in `ALWAYS_PROTECTED` and
  `LOCAL_ONLY_PATHS` (dashboard session required even with `requireLogin` off;
  loopback or CLI token only), with guard tests pinning 403/401.
- Transport tests were aligned with the undici-8 fetch path (global.fetch stubs
  alone no longer intercept `proxyAwareFetch`); the direct no-proxy path now
  carries an Agent dispatcher by design. The second got-scraping assertion is
  recorded in `known-fails` because that JA3 path is disabled.
- Providers/alias/OAuth-URL baselines verify byte-for-byte. No fork behaviour
  was overwritten by the merge.

# v0.5.112-3 (2026-11-06)

## Features
- **Model Catalog**: add an "Enforce catalog pricing" switch (default off).
  When on, request cost uses the price resolved by the Resolution order above
  and a per-model override edited on the Pricing page is ignored for usage
  while the catalog resolves a price; the override still fills models the
  catalog cannot price at all. Off keeps the previous precedence, where the
  Pricing-page override always won. The flag rides the process-global catalog
  source, so the per-token cost path and independently bundled chunks agree,
  and toggling it refreshes the resolver like priority/clamp do

## Fixes
- **Combos**: a combo member answering HTTP 200 with zero usable content — or
  an empty generation — re-ran the same member forever instead of advancing,
  hanging the request until the worker ran out of memory. The same-member retry
  loop swallowed the fall-through `continue`s; both paths now leave the retry
  loop so the combo tries the next member. Last-member and `content_filter`
  empties still return as-is, and transient-failure retries are unchanged
- **Providers**: the API-family pill ("OpenAI" / "Anthropic") is gone from
  built-in provider cards and now renders only for custom compatible nodes,
  whose family is user-chosen — an "OpenAI" chip on the OpenAI card said
  nothing

# v0.5.112-2 (2026-11-01)

## Features
- **CodeBuddy**: port the two still-open upstream PRs. #5342 adds the WorkBuddy
  5.9.3 attribution headers and `X-Root-Request-ID`, dual auth for `ck_` API
  keys (`X-API-Key` + `X-User-Id anonymous_<last8>`, no `X-Domain`) and OAuth
  JWT `sub`/`enterprise_id` extraction; rewrites `developer`→`system` and
  `max_completion_tokens`→`max_tokens` plus `reasoning_content`→`reasoning`
  for multi-turn thinking context in both CN and Intl; keeps caller system
  prompts on Intl instead of dropping every one; covers API-key-only
  connections in the test/validate/usage paths; and adds error rules for
  11158 / 14018 / 11140. #5217 reworks the conversation headers:
  `withConversationHeaders()` reads and writes case-insensitively, derives a
  stable id, is idempotent on a second pass and preserves caller ids; the Intl
  error parser branches on the 11128 message instead of the code; and
  `session_id` / `prompt_cache_key` / `conversation_id` are forwarded in the
  body. The CLI build also scrubs `.build-home` from `.nft.json` traces and
  fails before `npm pack` if a stray one survives. #5032 and #5132 are
  deliberately excluded: #5132 is already implemented here, and #5032 targets
  a `buildHeaders` signature that no longer exists

## Fixes
- **Providers**: the Custom Headers card now advertises the post-hook values
  requests actually send. `resolveStaticHeaders()` composes the registry
  transport with the header hooks — the static half of
  `DefaultExecutor.buildHeaders()` — and the overrides route serves it as
  `builtinHeaders`, with blocked names filtered out and per-request ids
  dropped (hooks run twice, differing keys discarded) so no row changes on
  reload. Auth is never applied, so every advertised row stays saveable, and a
  row saved from stale values no longer silently reverts the hook rewrite:
  codebuddy-intl showed `IDE/2.108.1` / `IDE` while requests went out as
  `WorkBuddy/5.9.3` / `WorkBuddy`, and the same drift is fixed for kimi, cline
  and minimax. Diff-on-save in the card compares against what is actually
  sent, so untouched rows still never become overrides.

# v0.5.112-1 (2026-10-29)

Merged upstream v0.5.112 into the fork. This section includes the full upstream
release notes and the fork-side merge work.

## Features
- **MiniMax Code**: add lease auth mode that rides the desktop app's sign-in through a named-pipe/unix-socket broker (length-prefixed JSON protocol, broker-owned token refresh — no refresh token held locally since MiniMax tokens are single-use), with a dashboard lease button and usage attribution
- **Nace Drex**: add the `nace` provider to the System One lane with `drex`, `drex-v2.0` and `drex-max`
- **CommandCode**: align request headers with the official CLI 1.88.0 through a shared `commandCodeHeaders` service
- **Codex**: add `gpt-6.1-terra` (responses-lite lane, GPT-6-Lite thinking levels)

## Fixes
- **NVIDIA NIM**: normalize assistant `reasoning` aliases to `reasoning_content` before forwarding, avoiding NIM's duplicate-field 400 when clients send both.
- **Lazy Runtime**: make the on-demand wreq-js/playwright-core installer work inside published builds — fetch `createRequire` at runtime instead of the bundler-stubbed static import, mark the runtime-dir `import()` calls `webpackIgnore` so file URLs are not captured as bundle chunks, anchor npm to the runtime dir with a minimal `package.json`, and wipe + reinstall once when npm exits 0 on a partially-extracted package (#5245)
- **Docker**: bake `wreq-js` and `playwright-core` into the runner image's `node_modules` (builder-stage isolated install) so OpenCode Free resolves without runtime downloads (#5245)
- **Chat**: surface upstream SSE `error` frames in non-streaming responses — answer with the upstream status (4xx/5xx) and message instead of swallowing them into a generic 502
- **Translator**: enforce Gemini protobuf type predicates on schema `items` and `properties` instead of forwarding shapes the upstream would silently mistype
- **Providers**: keep full `LLM|id|secret` (Muse) key strings opaque in bulk-add instead of splitting on the first pipe into name/key, auto-naming them LLM 1, LLM 2, …
- **DeepSeek**: replace the vendored PoW hash implementation with a noble-hashes keccak port (DeepSeekHashV1, SHA3-256 with round 0 skipped), shrinking `deepseek-pow-hash.js` by ~430 lines
- **GitHub Copilot**: apply Claude 5.5 thinking rules to Copilot's dotted model ids (`claude-opus-5.5*`, `claude-sonnet-5.5`) and make `claude-haiku-5.5` adaptive-only on its Anthropic-native shim, whose budget-shaped thinking comes back 400

## Fork merge notes
- `package.json` / `cli/package.json` stay on the fork version (`0.5.112-1`)
  and keep the fork's `@raruu/9router` name. Upstream changed no dependencies
  in v0.5.112 (version lines only).
- `thinkingUnified.js` keeps the fork's `effectiveCfg` call (level clamping
  with the `thinkingEnforce` opt-out) and takes upstream's new `cleanModel`
  argument for the Claude 5.5 adaptive-display fix; the fork's `enforce`
  block and `thinkingFormatOverride` precedence are untouched.
- `codebuddy-intl.js` is the semantic union of two fixes for the same 11128
  channel-verification rejection: the fork's stable per-conversation
  `X-Conversation-ID` (uuid5 over the session key, A/B verified live) is
  kept, while `X-Request-ID` / `X-Conversation-Request-ID` /
  `X-Conversation-Message-ID` now share one request id as the official
  plugin sends (upstream's contract, locked by `codebuddy-channel-headers`).
- `codebuddy-block-backoff.test.js` is a comment-level union — both sides
  made the same semantic change (request-scoped asserts, combo advances, no
  cooldown); the fork's test name and header comment stay.
- No inherited tests needed alignment; providers/alias baselines verify
  byte-for-byte (upstream's `nace`/`gpt-6.1-terra`/commandcode entries merge
  alongside the fork's `runcrate`/ollama-local ones) and `known-fails.txt`
  is unchanged. MiniMax lease endpoints sit in `ALWAYS_PROTECTED` +
  `LOCAL_ONLY_PATHS` in `dashboardGuard`.

# v0.5.111-1 (2026-10-28)

Merged upstream v0.5.111 into the fork. This section includes the full upstream
release notes and the fork-side merge work.

## Features
- **Ollama**: add `ollama-local` TTS provider serving the Phonon family (15 tags, 38 preset voices), normalizing the requested format to wav/pcm, falling back to an installed tag and the `default` voice, and wrapping raw PCM in a WAV header so the dashboard can preview it
- **Ollama**: add `ollama-local` embedding adapter for `/v1/embeddings`, normalizing a saved host that carries a `/v1` or `/v1/embeddings` suffix and sending a bearer token only when an API key is configured; catalog the 14 embedding model families with their dimensions
- **Providers**: add Runcrate (`rc`) — OpenAI-compatible upstream serving DeepSeek, GLM, Qwen and gpt-oss models, validated through `GET /api/v1/billing/balance` because the public `/v1/models` answers 200 for any key
- **CommandCode**: add Kimi K3.1 Pro to the catalog with the upstream id kept verbatim, riding the existing NDJSON `/alpha/generate` lane
- **OpenCode Go**: add Kimi K3.1 Pro on the chat lane with vision/video input, 1,048,576 context, 131,072 max output and dedicated K3 pricing

## Fixes
- **CLI Tools**: stop the Pi card from resetting every `contextWindow`/`maxTokens` in `~/.pi/agent/models.json` on Apply, add per-model context-window and max-output selectors, and sanitize corrupt cap values instead of writing them back
- **CLI Tools**: treat `name === id` as unset on Apply so a hand-edited Pi model label is no longer overwritten
- **OpenCode**: normalize a caller tool that collides with the OpenCode fingerprint in place (keeping the caller's name and adopting the fingerprint schema) instead of aliasing it to `<name>_client` and restoring it on the response (#4971, #5011)
- **OpenCode Free**: restore the free tier by sending the TLS ClientHello the upstream accepts (via optional `wreq-js`, fail-open to native fetch), minting session ids from the current time instead of a sha256 digest, and always pairing the CLI `<env>` system marker with a declared tool list
- **OpenCode Free**: cap the published context window of `oc/deepseek-v4.1-flash-free` at 330k so clients compact before the backend's limit (#5097)
- **Translator**: convert `image_url` parts inside `role:"tool"` messages to Claude image blocks instead of forwarding them verbatim and failing with a 400 (#5125)
- **Headroom**: compress only text leaves and copy them back into the original fields, preserving native Claude documents, tool-use ids/inputs, tool results, signed thinking, citations and cache controls (#4670)
- **DeepSeek**: send `deepseek-flash` upstream for `deepseek-v4.1-flash`, whose catalog id the API rejects (#4940)
- **Claude**: keep adaptive thinking for Haiku 5.5 and downgrade to `enabled/10000` only below major version 5 (#5183)
- **Thinking**: keep `reasoning_effort: max` for GPT-5.6 / GPT-6 served through OpenAI Compatible nodes instead of clamping it to `xhigh` (#5186)
- **Codex Image**: drive the `image_generation` tool call from `gpt-6-sol` instead of the legacy `gpt-5.6-terra` host, and add `cx/gpt-6-sol-image`; drop the `gpt-5.6-{sol,terra,luna}-image` aliases they supersede
- **Capabilities**: match `*gpt-6*image*` before the generic `gpt-6` family pattern so `gpt-6-sol-image` resolves as an image model instead of inheriting the chat caps (vision/reasoning/1.05M window) and losing `imageOutput`

## Fork merge notes
- `package.json` / `cli/package.json` stay on the fork version (`0.5.111-1`)
  and keep the fork's `@raruu/9router` name. Upstream changed no dependencies
  in v0.5.111 (version lines only).
- `executors/base.js` `execute()` carries both parameter families: the fork's
  `timeoutMs`/`timeoutOverride` per-provider connect timeout and upstream's
  `directFetch` transport override for the OpenCode TLS fingerprint.
- `thinkingLevels` keeps the fork's precedence (explicit user-catalog list >
  `thinkingFormatOverride` > codex registry levels > pattern table > format)
  and the `thinkingEnforce` exception; upstream's #5186 fix (effort `max` for
  GPT-5.6/GPT-6 on OpenAI Compatible nodes) is inserted into the fallback
  chain, gated by the fork's `isCompatNodeProvider` instead of upstream's
  inline `openai-compatible-` prefix check.
- `tts.js` keeps the fork's auth (`validateApiKeyWithVoiceFallback`, provider
  display labels, `needsCredentials`) and folds in upstream's `ollama-local`
  no-credentials path and `body.response_format` fallback.
- The `ollamaLocal` TTS/embedding adapters register beside the fork's
  compat-node adapters; `openaiCompatNode` dispatch is kept in both registries.
- No inherited tests needed alignment (every upstream suite passes against the
  merged behaviour); providers/alias baselines regenerated, additive only
  (`runcrate`, ollama-local TTS keys); the no-regression gate's path key is
  now checkout-portable.

# v0.5.109-2 (2026-10-24)

Merged upstream v0.5.109 into the fork. This section includes the full upstream
release notes and the fork-side merge work.

## Features
- **Combos**: add Smart Router (System One) evaluation with adaptive session stickiness (Smart Switch, Strict Lock, Per-Turn) to retain prompt cache; introduce SmartPolicyModal and System One router picker in dashboard (#4975)
- **Combos**: add search box for combo list with case-insensitive filtering by name and model IDs, filtered count, clear action, and selective bulk actions (#9b4ea9e)
- **Image & MITM**: support reference image inputs (base64 and data URIs) for Gemini and Antigravity image generation; ensure MITM directory is auto-created on startup (#4981)
- **Web Providers**: add web provider executors (`deepseek-web`, `gemini-web`, `muse-web`, `chatgpt-web`, `uc-web`, `veoaifree-web`), shared browser pool (`browserPool`), TLS impersonation via `wreq-js` for `grok-web`, lazy runtime installer for Playwright/wreq-js, and browser session cookie capture (#38a0c44)
- **Providers**: add SenseNova provider support (`sensenova-6.8-flash-lite`, U1.5 image models) with image configuration options and connection validation (#5079)
- **Ollama**: support System One decision models (`clef`, `clef-flash`) with host path normalization (#4731)
- **RTK**: support user-authored custom system prompt injected across OpenAI, Responses, Claude, Gemini, and Kiro request shapes (#8a84204)
- **STT**: add Codex OAuth transcription provider (`cx/transcribe`), reusing existing Codex OAuth chat connections with 24 kHz PCM16 WAV conversion and bounded private temp files (#5074)

## Fixes
- **CodeBuddy**: send the plugin's request/conversation id headers (`X-Request-ID`, `X-Conversation-ID`, `X-Conversation-Request-ID`, `X-Conversation-Message-ID`) on CN and intl chat requests — without them the gateway's channel check rejects every call with `400 / 11128 "request illegal"`
- **CodeBuddy**: align the `#5024` backoff tests with the current request-scoped contract — `checkFallbackError` reports `requestScoped: true` for unclassified 4xx, and a combo now advances past a malformed CodeBuddy body instead of stopping on the first member
- **Combos**: advance past request-scoped 4xx rejections (validation, unsupported parameter, context overflow) instead of terminating combo (#5057)
- **Combos**: fall through to next member when streaming response returns HTTP 200 but produces zero content frames (#ca7b540)
- **Combos**: try next model when provider returns HTTP 400 for insufficient credits or balance too low (#4713)
- **Antigravity**: dynamically resolve unadorned models to tiered variants from client `reasoning_effort` (#82aeb90)
- **Antigravity**: update User-Agent to `hub/2.24.0` resolving HTTP 404 on Gemini 4 Argon; add `gemini-4-argon-medium` and `gemini-4-argon-low` tiers, including them in quota tracking (#4816)
- **OpenCode**: send `reasoning_effort` instead of `thinking` object for `glm-5.3-flash-free` to prevent upstream 400 rejection (#32c5f30)
- **OpenCode Free**: honor `low|high|max` reasoning efforts for `oc/deepseek-v4.1-flash-free` instead of collapsing `low` to `high` (#313559f)
- **OpenCode Free**: full reasoning support for `oc/mimo-v2.6-flash-free` across plain OpenAI `reasoning_effort` enum and SSE aggregation / translators (#b833128)
- **Transports**: allow transports to declare thinking format; nest `reasoning:{effort,summary}` for OpenCode Go and Muse on `/responses` routes (#3014)
- **Streaming**: synthesize missing `id` on streamed tool-call fragments so strict OpenAI clients do not abort (#4992)
- **Streaming**: restore original caller tool names on OpenAI passthrough path when renamed by OpenCode fingerprinting (#4986, #4994)
- **DB**: strip NUL bytes from bound strings across all SQLite drivers to prevent write errors or truncation on raw binary values (#5055, #4917)
- **Usage**: support `/api/balance` for Ollama Cloud quota tracking (session 5h, weekly 7d resets, allowance/credits) (#5026)
- **CommandCode**: resolve short plan IDs (`go`, `individual-go-v1`) with 10-credit cap, colored percentages, and dedicated `/alpha/whoami` connection probe (#4a76b8d)
- **CodeBuddy**: back off and advance combo on international connection errors (HTTP 400 "request illegal" / "conversation id missing") (#5024)
- **Codex**: skip ChatGPT Free accounts for image generation and use Go-compatible `gpt-5.6-terra` main model (#b08f12d)
- **Qoder**: treat 10605 queue capacity signals as transient rather than billing blocks; add static model config for Sonus/Cantus; restore `PROVIDER_CAPABILITIES` table (#2720cd2)
- **Capabilities**: advertise 500k context window for Grok 4.7 matching upstream limit (#b065531)
- **GitHub**: refresh Copilot fallback model catalog with current models and set default fallback to `gpt-5-mini` (#dbdbb64)
- **OpenAI**: strip and rename `max_tokens` to `max_completion_tokens` to prevent 400 rejections on modern models (#7c42d8f)
- **Kiro**: normalize Anthropic model IDs and snapshot dates to Kiro-accepted upstream aliases; fix MiniMax casing to `minimax-m2.5` (#3ce2b82)
- **Headroom**: compress native Gemini, Antigravity, and Responses tool output text (#4070)
- **Headroom**: support native CommandCode requests stored under `params.messages` (#4552)
- **Security**: bump `undici` to 7.30.1 and bind Headroom port to `127.0.0.1` in docker-compose.yml (#08ef047)
- **Docker**: pin `node:22.23.4-alpine` and `.nvmrc` to address October 2026 security CVEs (CVE-2026-111497) (#32a064e)
- **Dependencies**: upgrade Monaco editor to 0.57.0 (DOMPurify 3.4.15) and pin CDN loader copy (#5883110)
- **Dashboard**: clarify API Key Created modal guidance that keys can be viewed or copied later from the list (#a3ca2f9)
- **Media Providers**: keep connection card for OAuth providers with API-key media lanes (#00dd3df)
- **Search**: reset regex state between model matches in search filters (#5853a88)
- **Pi Settings**: declare `existingProvider` before use in POST handler to prevent ReferenceError 500 (#342ecb0)
- **Tests**: triage master test suite (GLM-5.2 effort, gpt-6.1-sol codex capabilities, image SSRF mocks, refresh known-fails) (#b6a9ca4)

## Fork merge notes
- `package.json` / `cli/package.json` stay on the fork version (`0.5.109-2`)
  and keep the fork's `@raruu/9router` name. Upstream's dependency moves are
  taken (Next 16.4.2, Monaco 0.57.0, undici 7.30.1, `playwright-core`,
  `wreq-js`, `overrides` for dompurify/ip-address, optional `ajv`/`ws`);
  `express`, `http-proxy-middleware`, `selfsigned` and `react-is` are dropped
  because nothing in the tree imports them, while the fork's `sharp` (provider
  icon conversion) and `allowScripts` block are kept.
- `combo.js` is a real union: the fork's round-robin rotation, capability
  auto-switch, context-fit ordering and same-member retry loop run alongside
  upstream's Smart Router (sticky/strict/per-turn), the empty-stream failover
  peek, and the request-scoped 4xx advance — which now sets `advancing = true`
  so it leaves the same-member loop instead of re-running the member.
- `stream.js` exposes ONE `createPassthroughStreamWithLogger` carrying both
  `toolNameMap` and `responseModelOverride`. Keeping both sides would have
  declared the function twice, which `node --check` does not catch but is a
  hard `SyntaxError` at ESM import time.
- `thinkingUnified` keeps the fork's user-catalog `thinkingFormatOverride`
  above upstream's new per-transport `thinkingFormat`.
- `qoder` keeps upstream's `sendOnce` refactor and re-applies the fork's
  per-provider connect timeout inside it, leaving no dead `mergedSignal`.
- `stt` keeps the fork's `validateApiKeyWithRules` and `resolveSttConfig`
  (custom compatible nodes) and adds upstream's Codex OAuth refresh, retry and
  proxy handling; `sttCore` takes `signal`/`proxyOptions` alongside the fork's
  display label and compat-node URL resolution.
- `systemoneCore`: the compat-node kind URL still wins, the registry URL is
  built by `buildSystemoneUrl`, and `x-opencode-session` is sent only to the
  OpenCode lanes.
- Combos page keeps the fork's header-driven search as the single filter path
  (upstream's inline search box and its local state are dropped, since the
  dashboard header already owns the input); upstream's filtered count,
  search-scoped select-all, `SmartPolicyModal`, System One router picker and
  policy badge are kept, as are the fork's `ModelDetailModal` and its
  deliberate removal of the ctx/max row.
- `ModelSelectModal` keeps the fork's shared kind tables (which already include
  `systemone` and `video`) instead of upstream's inline copies.
- Media providers take upstream's image `extraField` (URL or upload) since the
  upload branch is now in `GenericExampleCard`, plus the fork's
  `providerServesKind` guard.
- Nine upstream tests were aligned with the merged behaviour (see the
  `fix(merge)` commit); the providers/alias baselines were regenerated and are
  additive only (`sensenova`, `ollama-local`). `known-fails.txt` drops the
  GHSA-vjc7 entry the fork had already fixed and records the pre-existing
  `strict-proxy` transport-message failure.

# v0.5.104-1 (2026-10-16)

Merged upstream v0.5.104 into the fork. This section includes the full upstream
release notes and the fork-side merge work.

## Features
- **Gemini**: add Gemini 4 Argon (`gemini`/`vertex`, plus a `high` tier on Antigravity) — non-dismissible gemini-level thinking, 1M context, Vertex defaults to `global` location
- **Usage**: Cursor IDE quota via DashboardService (spend + request buckets) (#4689)
- **Cursor**: resolve Auto (Server Picks) to the account's default agent model (#4692)
- **Quota**: anchored auto-ping schedule at fixed local times with timezone/DST support and schedule modal (#4848); unify mode selection into a 3-way toggle, default timezone to local, bring schedule config to the quota page
- **Providers**: add Nous Research OAuth + free-tier provider
- **UI**: model picker regex/negation search, Select/Deselect All, provider filtering, and per-provider wildcards
- **Hermes**: audio transcription via 9router — an "Audio STT" toggle in the card points the profile's `stt.openai.base_url` at `/v1/audio/transcriptions` with an STT-kind model picker (#4763)

## Fixes
- **Nous**: add missing attribution tags to API-key requests through compatible Chat Completions connections, preserving caller tags and identities (#4745)
- **Cursor**: recover long sessions from empty AgentService turns (#4690); hold strictProxy on the AgentService h2 path (#4696)
- **OpenCode**: encode inverted timestamp in translated session IDs so non-OpenCode clients pass Zen free-tier checks (#4780); inject `reasoning_content` placeholder for Zen multi-turn chats (#4805); move free tier to `/inference/v1` with the v2 client fingerprint (#4842)
- **OpenCode Zen**: use attested free-tier identity for `-free` models on keyed lane (#4784)
- **OpenCode Go**: route `claude-haiku-5-5` to `/messages` with adaptive thinking (#4727); drop `response_format` for the deepseek family (relay rejects with a bare 400)
- **Capabilities**: add missing OpenCode Free reasoning entries (space-bunny & co) so `reasoning_effort` stops being silently stripped; advertise PDF input for current Claude models (#4761)
- **Combos**: fallback when a model returns HTTP 200 with zero usable content (#4750)
- **Qoder**: surface add-on (free-credit promo) quota in the quota tracker (#4758)
- **Translator**: return Claude messages for forced SSE JSON responses (#4789)
- **Vertex**: honor API-key project/location for Gemini 4 Argon (#4821)
- **GitHub**: route Copilot embeddings to `api.githubcopilot.com` (#4793)
- **Codex**: drop retired gpt-5.5 from registry, image, and auto-ping; CLI preset default to `gpt-6.1-sol`
- **Gemini**: drop sampling params and order functionResponse-last for Gemini 4 (#4802)
- **Models**: expose no-auth free providers in `/v1/models`; prune custom models on node deletion
- **Usage**: token fallback for `input_tokens` rows in 24h/today stats; stable key masking
- **Dashboard**: unclip proxy dropdown and tooltips via body portal
- Avoid Headroom compression warnings caused by large unchanged tool schemas (#4809)

## Fork merge notes
- Conflict resolutions kept both sides: `package.json` / `cli/package.json`
  stay on the fork version (`0.5.104-1`) and keep the fork's `@raruu/9router`
  name; `CHANGELOG.md` keeps the fork section layout (upstream's v0.5.99 notes
  were already folded into `v0.5.99-1`, so only its two late additions — Hermes
  audio STT #4763 and the Headroom warning #4809 — moved into this entry).
- The CodeBuddy Intl `X-Conversation-*` fix (#4928, `v0.5.99-6`) and the
  Thinking Classifier work (`v0.5.99-1`…`-5`) are retained.
- `ModelSelectModal` unions the fork's kind/strict filtering and configured-list
  catalog with upstream's live connection fetch, deactivated-provider filter,
  `enabledModels` filter, regex/negation search, batch select and wildcard
  headers; `filterModelSelectGroups` now parses the structured query.
- `usageRepo` keeps the fork's mask-keyed per-key aggregation (raw keys never
  reach the client) alongside upstream's `trim()` masking and `input_tokens`
  fallback; `combo.js` keeps the fork's same-member retry loop, and upstream's
  zero-content fallback advances to the next member instead of re-running it.
- OpenCode tests track the v2 fingerprint (`read`/`shell`, `/inference/v1`);
  the providers baseline was regenerated and the baseline verifiers pass.

# v0.5.99-6 (2026-10-16)

## Fixes
- **CodeBuddy Intl**: every `cbai/*` request failed with HTTP 400 code 11128
  ("conversation id missing") after the intl gateway added channel verification
  on 2026-10-15 — the executor now sends the `X-Conversation-*` header family
  the official IDE sends: a conversation id derived stably from the session
  key, plus fresh per-request and per-message UUIDs (#4928)

# v0.5.99-5 (2026-10-13)

## Features
- **Thinking Classifier**: a profile chooses what text its decision model
  classifies — the newest turn with any text, tool results and assistant
  messages included (the new default), the newest user message (the previous
  behavior), or a tail window of the last few turns bounded by a turn count and
  a token budget. Later requests in an agent run are tool results, not user
  messages, so the old input re-sent the original prompt and decided the same
  level for the whole run. The extractor reads all four wire shapes (OpenAI
  tool results, Claude `tool_result` blocks, Gemini `functionResponse`,
  Responses `function_call_output`), the Gemini scan is now role-aware, and the
  token budget uses the same CJK-aware estimate as combo context fit

## Improvements
- **Thinking Classifier**: the create/edit form lays its settings out as
  full-width wrapping fields — Timeout mode sits directly before Timeout (ms),
  a lone field fills its row, and threshold cut rows stretch to the full width

# v0.5.99-4 (2026-10-12)

## Features
- **Thinking Classifier**: a **Default tier** dropdown picks the profile that
  runs when a client sends no thinking intent at all (no effort value and no
  `thinking`/`thinkingConfig` object); any intent the client does send always
  wins, and an unknown or inactive stored name is ignored. The chosen level is
  written to the canonical `reasoning_effort` field so it re-emits in each
  target's native shape. Importing a profile file now opens a confirmation with
  an editable tier name, and the create/edit modal grows its question boxes to
  fit their content
- **Dashboard**: delete buttons on the Thinking Effort Classifier page and in
  its modal are red; the modal's Remove buttons are icon-only; the Active switch
  moved to the top of the form; the Import/Export icons are swapped

## Fixes
- **Dashboard**: the shared select duplicated its disabled placeholder with a
  caller-supplied empty option, so choosing "Default (no classifier)" snapped
  the display back to the placeholder and it could never be reselected

# v0.5.99-3 (2026-10-12)

## Features
- **Thinking Classifier**: a dashboard page for named effort tiers backed by
  System One decision models. Active tiers appear in every reasoning model's
  `capabilities.effort_tiers`, so a client picks one by sending its name as its
  effort value and the gateway swaps in the level the classifier chooses for the
  prompt. Profiles carry an ordered model fallback list (uniform or per-model
  timeouts), argmax (one probability question per level) or threshold (one 0–1
  score plus cuts) questions, a comma-separated level chain per question
  (`max,xhigh,high` — the first level the target supports is sent), JSON
  export/import, and an inline test box
- **Usage → Details**: requests that ran through a classifier now show the
  chosen level, the per-question scores, and the model that answered with how
  long it took
- **Media Providers**: anthropic-compatible custom nodes can serve the per-kind
  endpoints (image, TTS, STT, video, embedding, System One) instead of being
  hidden from every media page

## Fixes
- **Models**: a combo member's prefix is resolved from its provider node, so a
  member on a node whose connections are all deactivated keeps its pinned
  catalog capabilities instead of falling back to provider-agnostic rules and
  advertising levels it never declared

# v0.5.99-2 (2026-10-10)

## Features
- **Providers**: manually lock or unlock a connection from its row — locking
  opens a duration dialog (minutes/hours/days, 1 min–30 days) and blocks every
  model on that connection (account-level `modelLock___all`) until the timer
  expires; unlocking clears every model lock and resets the connection's health
  state
- **Combos**: per-provider retry scope — "Only these errors" / "All except
  these" limits Combo Retries to, or excludes, specific HTTP status codes
  across member and per-key modes

## Fixes
- **Combos**: a 502 (e.g. a fetch connect timeout) locked the account for the
  30s transient default, which outlasted a provider's smaller Max backoff, so
  the configured retry was silently skipped; the lock is now capped to Max
  backoff for any retry-eligible status, exact provider resets and
  non-retryable statuses stay untouched, and the console logs a "retry
  skipped" line plus the real underlying status instead of the wrapper 503

# v0.5.99-1 (2026-10-09)

Merged upstream v0.5.99 into the fork. This section includes the full upstream
release notes and the fork-side merge work.

## Features
- **Antigravity**: refresh model catalog with Gemini 3.8 Flash (High/Medium/Low), Gemini 3.6 Flash, and Gemini 3.1 Pro High; remove deprecated 3.5/3-flash models; update MITM default to `gemini-3.8-flash-medium`
- **Antigravity**: add Claude Sonnet 5.5 and Opus 5.5 support with reasoning effort variants, pricing, and family quota routing
- **Bedrock**: add Amazon Bedrock (`bedrock` and `bedrock-xai`) provider with static keys, AWS SSO profiles, native SigV4 signer, and shared EventStream decoder (#4157)
- **Hermes**: per-profile configuration across API, Dashboard card, and CLI menu with bulk apply, scoped reset, and auxiliary roles (#4660)
- **API Keys**: per-API-key access control — restrict keys to allowed combos and models via interactive modal
- **ElevenLabs**: add Scribe speech-to-text support (#4537)
- **Proxy Pools**: add Netlify serverless relay proxy pool with digest-deploy API and dashboard management modal
- **Providers**: add MiniMax Code (`mcode`) credits provider
- **System One**: support Cloudflare AI `clef-flash` endpoint
- **Codebuddy CN**: sync catalog with 2026-09-30 server config
- **Dashboard**: open 9Remote sidebar item directly to website

## Fixes
- **Dashboard**: fix mobile layouts for API Keys card (alignment, code wrap), header breadcrumbs (overflow collision), model chips (full width, break-all), and Claude CLI settings
- **Gemini**: do not treat properties map as schema node when tool parameter is named `properties` (#4620); rename `$ref` keys in `functionResponse` payloads
- **Translator**: uniquify duplicate `tool_call_ids` for Gemini (#4532)
- **Capabilities**: mark GLM-5.3 as unable to disable thinking (#4656); correct GLM-5.2/5.3 context window to 1M (#4544)
- **Combos**: show compatible node models in picker without an active connection (#4659)
- **CLI**: take `connect` models from server; add `show`, `--save`, Pi and Oh My Pi; store full model IDs in TUI combos
- **Kimi**: route Responses clients to Kimi Code `/responses` endpoint
- **Cursor**: forward reasoning effort to AgentService Run; reject empty turns without successful stop
- **Codex**: preserve explicit tool strict flags; track exact image token usage
- **Ollama**: report `prompt_eval_cached_count` as cached tokens in usage tracking
- **Muse**: route Responses-only models to declared transport and nest reasoning effort
- **TTS**: accept server model and voice in self-hosted example

## Fork merge notes
- Conflict resolutions kept both sides: `package.json` / `cli/package.json`
  stay on the fork version (`0.5.99-1`) and keep the fork's `@raruu/9router`
  name, and `CHANGELOG.md` keeps the fork section layout (upstream's notes
  folded into this entry). The CLI gains upstream's `show` command, `--save`,
  Pi and Oh My Pi support alongside the fork's tweaks.
- **Both per-key systems coexist.** Upstream's access control (restrict a key
  to selected combos/models; `accessRestricted`/`accessAllow` columns, the
  `keyAccess` engine, gates in every `/v1` handler) lands next to the fork's
  per-key limits + `allowedModels` (its own columns, gates and `/v1/models`
  filtering). Every handler runs both gates; `/v1/models` applies both
  filters. A key restricted by either system can only call what both allow.
- **The Endpoint page keeps the fork's key editor.** The limits /
  allowed-models dialogs, reset-usage and rotate-key actions supersede
  upstream's `KeyAccessControls` UI, which is not rendered (its engine,
  columns and API remain wired for upstream's tests and handler gates).
  Upstream's mobile layout tweaks on the endpoint page were dropped with it.
- **Schema 5→6** adds the access columns next to the fork's limit columns;
  the pre-change safety backup triggers as `schema-5-to-6` on upgrade.
- **`systemoneCore` URL precedence**: the fork's compat-node kind endpoint
  (`kindBaseUrls.systemone` or the node's baseUrl) → per-connection baseUrl →
  registry `systemoneConfig.baseUrl`, now followed by upstream's
  `{accountId}`/`{model}` placeholder substitution and the
  `getModelUpstreamId` body rewrite (Cloudflare `clef-flash`).
- **`capabilities.js` keeps the fork's catalog machinery**: the `qoder` table
  survives and upstream's `minimax-code` table lands beside it. Upstream's
  GLM-5.3 `thinkingCanDisable: false` fix (#4409, per z.ai docs the 5.3 line
  rejects disabling thinking) supersedes the fork's pattern on the plain
  5.3 entry; the fork's multimodal `*glm-5.3-flash*` pattern row survives.
- **`chatCore` carries both paths**: the fork's MAXOUT clamp before dispatch
  beside upstream's `modelTargetTransport` fallback for format-mismatched
  models and the Responses forced-SSE→JSON path.
- **`apiKeysRepo` / `db/index.js` carry both column sets** through
  `rowToKey`, create/update (fork's transaction, rotation, limits + access
  columns) and backup export/import (a backup without `access` restores
  unrestricted; malformed `access` is refused).
- Test adaptations: `key-access-handlers` / `codex-image-usage-persistence`
  mocks extended with the fork's auth seams; `key-access-migration` fixture
  stamped with the fork's migration chain (schema 4 / backup 5) and the
  backup-name assertion moved to `schema-5-to-6`;
  `combo-capabilities-merge` + `model-catalog-thinking` updated for #4409
  (a GLM-5.3 member can no longer disable thinking).
- Baselines regenerated after the merge: providers 93 (bedrock, bedrock-xai,
  minimax-code, minimax-code-global added; kimi gains its `/responses`
  transport), alias map gains `mm`/`mmg`, OAuth URLs unchanged.

# v0.5.95-5 (2026-10-07)

## Features
- **Model Catalog**: output clamp — a client-sent output cap above the model's
  Max output is lowered to it just before dispatch (a generic client sending
  `max_tokens: 200000` against a 128000 model otherwise gets a 400 or a silent
  truncation). Per-rule tri-state `clampMaxOutput` plus a global "Clamp output
  to Max output" toggle below Resolution order; a rule's setting overrides the
  toggle. Only engages against a ceiling a layer explicitly declares — the 64K
  fallback never caps a client that knows better
- **Model Catalog**: context window as a share of the inherited size — a rule
  sets `contextWindowPercent` (1–100, e.g. 80% of a 1M pattern = 800K) instead
  of an absolute count, so a refetched OpenRouter/table value re-derives
  automatically; mutually exclusive with the absolute input, computed at
  resolution time, and the most specific matching rule decides between the two
- **Combos**: the Combo Info members table shows each member's catalog Min
  output floor beneath its output cap, with a tooltip explaining that a
  smaller client-sent cap is raised to it before dispatch

# v0.5.95-4 (2026-10-06)

## Features
- **Console Log**: retention is a runtime setting — the server buffer and the
  dashboard keep up to `consoleLogMaxLines` lines (10–10000, default 200),
  editable from an inline toolbar control and applied without a restart;
  shrinking trims the existing buffer immediately
- **Providers**: the Custom Headers card gains Export/Import — export
  downloads every displayed row as JSON, import validates the file against the
  server's override rules and merges it into the editor for review before Save

## Fixes
- **Translator**: Responses tool outputs carrying `input_image` parts (Codex
  view_image / screenshots) are forwarded as image blocks instead of
  stringified base64, which billed multi-MB screenshots as text and blew past
  Claude's 1M-token limit (#4518 by @hhalai007)

# v0.5.95-3 (2026-10-03)

## Features
- **Providers**: media kinds now cover what each provider actually carries —
  OpenRouter gains `image` (its config, adapter and models were already wired
  but undeclared), NVIDIA gains a self-hosted Riva `sttConfig` (its hosted API
  exposes no ASR route) and Runway ML gains `videoConfig` plus a task-API
  adapter mapped onto the pollable `/v1/videos` job shape; a
  registry-kind-coverage test pins the invariant so a provider cannot carry an
  undeclared model kind
- **Dashboard**: media provider pages list providers by served models rather
  than declared kinds — providers that gained media models (or received a
  user-added custom model) now appear, and custom compatible nodes carrying
  media models are listed too. Custom providers render in their own section
  with a circle loader while fetching, and the embedding page's Add Custom
  Embedding button is replaced by that section's hint (create an
  OpenAI-compatible provider plus an Embedding model instead)

## Fixes
- **Combos**: Combo Info now shows Min output — `minOutput` is catalog-only, so
  the combo capability merge dropped it; it merges like the other numeric
  limits (best member by default, smallest under the "min" strategy) and is
  clamped to the merged max output
- **Dashboard**: custom provider cards on media pages resolve their uploaded
  icon (falling back to the generic OpenAI/Anthropic icon) instead of
  hardcoding `/providers/{id}.png`, which always 404'd for user-created ids

# v0.5.95-2 (2026-10-02)

## Features
- **Providers**: custom (compatible) nodes expose the Custom Headers card —
  per-provider header overrides were already applied at dispatch, but the card
  hid itself when the provider had no registry headers, so custom endpoints
  could never reach the setting; the card now renders with an empty state and
  saves under the node's id, which is the key the dispatcher looks up
- **Model Catalog**: the OpenRouter fetch maps the reasoning contract —
  `supported_efforts` becomes the picker's level list (stored in picker order)
  and `mandatory: true` pins thinking on, so a level the model accepts is
  always offered and a disable option its wire rejects is never shown; a
  `reasoning` object alone also marks the model as reasoning-capable
- **Model Catalog**: new resolution order `user > hardcoded (provider exact) >
  openrouter > hardcoded` — the provider-scoped hardcoded rows are re-applied
  over the fetched OpenRouter catalog, so a gateway's own numbers survive a
  fetch while OpenRouter still refines the generic layer
- **Model Catalog**: entry preview dialog (Catalog Entry) — every row in all
  three sources opens a read-only view styled after Model Info with the
  applied pattern, limits, capabilities (including thinking levels), pricing
  source, OpenRouter provenance and the raw JSON
- **Model Catalog**: minimum output floor — a new `minOutput` capability raises
  a client's too-small output cap just before dispatch, so a reasoning-heavy
  model cannot spend the whole budget thinking and return an empty turn. Only
  explicitly sent caps are raised (an absent cap keeps the upstream default),
  the floor is clamped to the model's own `maxOutput`, and it applies to any
  provider or pattern — including custom nodes — instead of being hardcoded
  per executor (generalizes #4387, whose executor-local clamp only covered
  OpenCode Free muse-spark)

## Fixes
- **Login**: the default-password hint follows the password source that login
  actually accepts — a saved password or `INITIAL_PASSWORD`; an unavailable
  status now hides the hint instead of claiming a default password. Based on
  #4454 by @will-bogusz
- **CLI**: `--foreground` / `--supervised` and `TRAY_MODE=0` stop supervised
  environments (systemd, Docker CMD, PM2) from silently falling into tray mode
  after `--skip-update`, which printed a background message and exited, causing
  infinite restart loops. Based on #4451 by @ege-arhan
- **Providers**: moving an account up/down persisted the wrong order — the
  swap wrote raw 0-based indices for only the moved pair, in parallel, and the
  server's per-PUT renumber plus the updatedAt tiebreak resolved the collision
  nondeterministically, so a move could land elsewhere (or at the top) after a
  refresh. The write now covers every row's final 1-based position in
  sequential ascending order, checks each response and refetches on failure;
  rapid clicks are queued. Based on #4280 by @StevanusPangau, extended to the
  media-providers Connections card, which carried the same bug

# v0.5.95-1 (2026-10-01)

Merged upstream v0.5.95 into the fork. This section includes the full upstream
release notes and the fork-side merge work.

## Features
- **Hermes**: sync the auxiliary role picker with Hermes 0.21.5 (`hermes_cli/config_defaults.py`) — add TTS Audio Tags, Triage Specifier, Kanban Decomposer, Profile Describer, Review and Goal Judge; drop Web Extract, which stopped calling an LLM
- **CLI**: Hermes profile selection in the settings menu — per-profile status header, Quick Setup and Reset scoped to the picked profile, plus "Apply to All Profiles"
- **Dashboard**: per-profile Hermes config — profile selector with status dots and run command, Apply/Reset scoped to the selected profile, per-profile Manual Config paths, and an "Apply to All Profiles" action
- **Hermes**: profile-aware settings API — target a profile with `?profile=`/body, list them via `GET /api/cli-tools/hermes-profiles`, and apply endpoint + API key to every profile in one call (`applyToAll`)
- **Providers**: add Meta Muse provider with OAuth login and model catalog; add v1m System One provider
- **GLM**: add Z.ai OAuth login to GLM Coding (dual-auth)
- **Codex**: add GPT-6.1 Sol; expose 1M context variants for GPT-6 and GPT-5.6; add gpt-daybreak/reserve models and route bare `gpt-5.x`/`gpt-6.x` slugs to codex
- **Claude**: add Claude Sonnet 5.5 (plus `claude-opus-5.5` models in the Kiro registry)
- **CLI**: add `connect` command for remote 9Router servers
- **Providers**: per-provider custom header overrides from the registry
- **Agnes**: seed the 2.5/3.0 model ids in the registry
- **Usage**: sync `?provider=` URL param with provider filter for bookmarkable deep links (#4395)
- **Dashboard**: drop NEW badges in sidebar, mark 9Remote as HOT

## Fixes
- **Codex**: GPT-6.1 Sol publishes its real Codex OAuth window — the model was
  registered and asserted at 272k upstream, but its `PROVIDER_CAPABILITIES` row
  was missing, so the generic `*gpt-6*` pattern published the full 1.05M API
  window instead (upstream's own test fails on a clean upstream checkout too)
- **Codex**: the refresh lead drops from 5 days to 10 minutes — OpenAI rotates
  the refresh token on every refresh and revokes the whole session on reuse, so
  the old pre-rotation logged accounts out on auto-ping; the DB token snapshot
  is re-read before refreshing so a stale copy cannot reuse a rotated token
- **Hermes**: stop breaking the config write when an earlier save left the `model: ""` sentinel behind (duplicate-key handling in `config.yaml`)
- **Claude**: preserve intentional prefill from non-messages[] source formats; keep a trailing user turn so cleanup never yields assistant prefill
- **Claude**: cache a tool loop's final tool results with the 4th breakpoint
- **Claude**: resolve Sonnet 5.x to adaptive thinking so no forged thinking placeholders are sent; inject unsigned thinking placeholders for opencode-go DeepSeek `/messages` (#4436)
- **Thinking**: add `xhigh` to claude-adaptive thinking levels
- **Claude**: keep a user turn whose only block is `container_upload`
- **Capabilities**: publish real GPT-6/GPT-5.4+ context windows and combo token limits
- **Responses**: wait for real usage before emitting `response.completed`, bounded by a 3s watchdog
- **Codex**: stop refresh-token reuse that logs accounts out on auto-ping; preserve hosted web search on GPT-6 Sol/Luna; remove ghost models
- **Grok CLI**: send Grok CLI 1.0.44 so proxy stops returning HTTP 426
- **Proxy**: auto-fallback to insecure TLS on self-signed cert errors; hold strictProxy when no proxy resolves
- **Translator**: strip `errorMessage` and other non-standard schema keywords from Gemini tool schemas; dedupe same-name tools for DeepSeek models (#3333)
- **Codebuddy**: parse the 6004 rate limit error and extract `resetsAtMs`; forward `recurring` for codebuddy-intl quota packs (#4422)
- **CLI Tools**: replace `sk_9router` placeholder with first active dashboard API key
- **Dashboard**: exclude hidden providers from usage stats provider list
- **Capabilities**: add deepseek-v4-1-flash vision alias; add zed to live catalog providers

## Fork merge notes
- Conflict resolutions kept both sides: `package.json` / `cli/package.json`
  stay on the fork version (`0.5.95-1`) and keep the fork's `@raruu/9router`
  name, and `CHANGELOG.md` keeps the fork section layout. The CLI gains
  upstream's `connect` command and `confbox` dependency alongside the fork's
  `BIN_NAME` / prerelease-aware `compareVersions` tweaks.
- **Codex registry takes upstream wholesale** (per the fork's PR-adoption
  policy for evidence-based model lists): `gpt-6.1-sol`, the `[1m]` extended
  variants and `gpt-daybreak/reserve` land, and the dead `gpt-5.4` /
  `gpt-5.4-mini` / `gpt-5.3-codex-spark` / `gpt-5.4-image` entries go. The
  fork's exported `CODEX_CLI_VERSION` (tests derive from it) survives.
- **`stream.js` carries both terminal paths**: the fork's
  `responseModelOverride` rewrite and `data: [DONE]` sentinel for translated
  OpenAI streams (#4375) inside upstream's deferred-completion watchdog
  (`PENDING_COMPLETION_FLUSH_MS` / `flushPendingCompletion`).
- **`chatCore` / `base` / `chat.js` merge feature-wise**: the fork's
  per-provider `timeoutMs` override, `withRetrySignal` combo retries,
  `responseModelOverride` and context marker sit beside upstream's
  `providerOverrides` headers, `requestedModel` (Codex `enabledModels`
  account filter) and the DeepSeek same-name `dedupeTools` call.
- **`/v1/models` keeps the fork's combo resolver** — `comboCapabilities` /
  `comboEffortTiers` / `comboCapabilityContext` (limit strategy, effort-tier
  strategy, custom node prefixes, nested combos) supersede upstream's parallel
  `aggregateComboCapabilities` / `comboSeatLimits` implementation, which is
  dropped; upstream's `ALIAS_TO_PROVIDER_ID` map is taken for the static list.
- **`ModelSelectModal` applies upstream's Zed fix through the fork's seam**:
  `LIVE_CATALOG_PROVIDERS` is now `["cursor", "zed"]` in
  `modelSelectCatalog.js`, while Cline/ClinePass stay configured-list-only
  (the fork's live-catalog regression fix).
- **Provider page keeps both cards**: the fork's Timeouts and Combo Retries
  cards render alongside upstream's new per-provider overrides
  (`CustomConfigCard`).
- **`systemoneCore` URL precedence**: custom node kind endpoint
  (`kindBaseUrls.systemone` or the node's baseUrl) → per-connection
  `providerSpecificData.baseUrl` override → registry `systemoneConfig.baseUrl`.
- **`capabilities.js` keeps the fork's catalog machinery**: the
  `withCatalog` / `refine` seam and the hardcoded-catalog exports the sync
  builder reads survive, with upstream's step-2 catalog-limit overlay and the
  new Claude/GPT-6/Kiro entries landing inside it. `gpt-6.1-sol` was added to
  the Codex provider table (see Fixes).
- `tests/unit/provider-priority-insert-cost.test.js` is **kept**: upstream
  deleted it for touching the real user DB, but the fork's per-file
  `DATA_DIR` guard (`tests/setup/dataDirGuard.js`) makes it safe here.
- Baselines re-verified after the merge: providers regenerated (89 providers
  — Muse, TinyFish and v1m added), alias and OAuth URL snapshots unchanged.
- `tests/unit/codex-refresh-token.test.js` expectations follow the new
  10-minute Codex lead from the token-reuse fix.

# v0.5.91-4 (2026-09-30)

## Fixes
- **Codex**: the CLI identity headers move to 0.159.0 for GPT-6.1 Sol
  (`codex_cli_rs/0.159.0` in `version` / `User-Agent`), keeping the spoofed
  client in step with the installed Codex CLI. Based on #4473 by @emi-ran
- **Streaming**: OpenAI-format responses translated from other providers
  (Gemini, Ollama, …) now end with the `data: [DONE]` sentinel — only
  Responses passthrough streams emitted it, so strict OpenAI SDK clients hung
  until timeout on a translated stream that closed without one. Based on #4375
  by @semihisikman
- **Cline**: `cline` / `clinepass` force upstream streaming — a non-streaming
  request returns Cline's legacy `{"data":{...}}` envelope, which the client
  received verbatim; the SSE is now accumulated and converted back to JSON
  for `stream: false` callers. Based on #4267 by @flyfeel

# v0.5.91-3 (2026-09-29)

## Features
- **Providers**: custom OpenAI-compatible nodes can split their base URL per
  service kind (image, video, TTS, STT, embedding, System One) for providers
  that serve media on another host — Nararouter-style gateways keep chat and
  embeddings on one host, images and videos on another; a kind without an
  override keeps the main baseUrl, and the Add/Edit dialogs expose the URLs as
  one field per line
- **Endpoint**: the Create/Edit API Key dialogs pick allowed models per kind —
  one "Add <kind>" button per service (LLM, embedding, image, image-to-text,
  TTS, STT, video, System One) with a count of the entries already picked, and
  the picked values are listed as chips grouped by kind so LLM and media
  entries never mix; the kind list is the same taxonomy as the "Also expose in
  /v1/models" checkboxes, so exposure and key permissions cannot drift

## Fixes
- **API Keys**: a key whitelisted to a TTS model rejected every speech request
  — requests address the voice as a trailing segment (`openai/tts-1/alloy`)
  while the whitelist names the model (`openai/tts-1`); validation now retries
  with the voice segment stripped and keeps the 403 when the model itself is
  not allowed
- **API Keys**: `/v1/systemone` only checked that the key existed, skipping
  usage limits and allowed-model rules — a key restricted to chat models could
  spend System One requests; it now goes through the same validator as every
  other handler
- **Endpoint**: in the key picker, filtering by video or System One returned
  every model (LLM included) because the two kinds were missing from the typed
  set, and custom provider nodes were skipped for typed kinds entirely, so
  their registered media models never showed up

## Improvements
- **Tests**: the unit suite can no longer write into the real `~/.9router`
  data dir — a vitest setupFile points `DATA_DIR` at a per-file temp dir
  before any test import and cleans up even on crashes; two flaky tests fixed

# v0.5.91-2 (2026-09-28)

## Features
- **Providers**: custom models get a Model type dropdown (LLM, image generation,
  image-to-text, video, speech-to-text, text-to-speech, embedding, System One
  classifier) replacing the speech-to-text toggle — the kind routes the model to
  its service handler and drives /v1/models/{kind}; changing it on edit moves the
  record instead of leaving a duplicate behind
- **Providers**: Available Models is grouped per service kind for built-in and
  custom providers alike, so a provider's image/speech/embedding models (and
  custom media entries) are visible on its page with per-kind counts; custom rows
  gain the lock button on both page types
- **Endpoint**: "Also expose in /v1/models" is one checkbox per non-LLM kind
  (image, image-to-text, video, speech-to-text, text-to-speech, embedding,
  System One) — the default list advertises exactly the checked kinds, their
  models and combos; a legacy boolean setting reads as all kinds
- **Model Catalog**: user rules gain "Enforce level" — the requested thinking
  level (including none) is sent verbatim instead of being clamped to the
  model's minimum or remapped by the format (deepseek low→high, kimi xhigh→max, …)

## Fixes
- **Console Log**: following the tail is conditional on where the reader is — at
  the bottom keeps following new lines, scrolled up leaves the view alone
  (previously every append forced a jump to the bottom, making older lines
  unreadable during a combo fan-out or token refresh)

# v0.5.91-1 (2026-09-27)

Merged upstream v0.5.91 into the fork. This section includes the full upstream
release notes and the fork-side merge work.

## Features
- **Providers**: add Token Harbor provider and four OpenAI-compatible aggregator providers (dahl, atria, agnes, bai)
- **Claude**: forward `x-claude-code-session-id` on OAuth requests; merge client `anthropic-beta` flags and forward rate-limit headers; return thinking text to OpenAI-format clients
- **Codex**: add GPT-6 Sol and Luna support
- **CLI Tools**: support multiple model profiles for Codex CLI
- **Hermes**: multi-role model config (delegation + auxiliary slots)
- **OpenCode Go**: complete the Go catalog (40 models) with auto-fetch + family endpoint regex
- **Usage**: show and redeem free limit resets for cc accounts
- **Cline**: expose the `cline-free/*` tier and price it at zero
- **Combos**: display vision adapter models in an ordered table view

## Fixes
- **Claude**: decloak tool names when `toolNameMap` misses (#4342); update spoofed cli version to 2.1.280 to support Opus 5.5
- **Providers API**: make POST `/api/providers` O(1) and refuse silent key overwrite (#4350)
- **Capabilities**: stop caching the catalog source per module copy (#4351)
- **OAuth**: stop Zed paste-token crash and add IDE auto-import (#4359)
- **Dashboard**: resolve combo limits with the server's capabilities (#4360); lazy-load charts and `marked`, preload in background on idle
- **Responses**: carry the streamed output items in `response.completed` (#4307)
- **STT**: dispatch live-API-only Gemini models over the Live WebSocket transport (#4006)
- **Gemini**: guard terminal model turns and unresponded functionCalls in `normalizeGeminiContents`
- **Command Code**: replay raw byte chunks to preserve all NDJSON lines
- **Translator**: stop emitting empty `<think>` markers into OpenAI content
- **CLI Tools**: refresh Codex settings after apply (#4347); keep existing `ANTHROPIC_AUTH_TOKEN` when applying Claude settings
- **Tray**: native arm64 macOS menubar binary, no Rosetta required
- **CLI**: filter model selector by active connections and noAuth providers
- **Usage**: key live byApiKey stats by full api key to prevent team-key collision and preserve API key usage attribution
- **Tailscale**: cap enable-flow health wait at 20s

## Fork merge notes
- Conflict resolutions kept both sides: `package.json` / `cli/package.json`
  stay on the fork version (`0.5.91-1`), `CHANGELOG.md` keeps the fork section
  layout (upstream's notes folded into this entry), and the new cli tray
  script/comments were taken from upstream wholesale.
- **Combos adapter editor kept the fork's modal.** Upstream v0.5.91 reworked
  the capacity-adapter pool into an inline ordered table (`handleAdd` /
  `handleDeselect` / `handleRemove` on the card). The fork had already replaced
  that same section with a modal editor (`fd01860b`) plus the context-fit
  toggle; upstream's `getCaps` threading into `aggregateComboCapabilities`
  (server-resolved combo limits, #4360) is kept everywhere it applies, and the
  fork's modal editing wins for the pool UI itself.
- **Add-custom-model dialog merged feature-wise.** The fork's modal is a
  catalog-pattern picker with edit support; upstream's added the STT transport
  select. The merged dialog keeps the pattern picker and gains the
  "Speech to text" toggle + transport select, now derived from the model being
  edited (`existingModel.type`/`transport`) rather than set from an effect, so
  the dialog stays lint-clean. `handleAddCustomModel` takes both `catalogRef`
  (pattern pin) and `caps`/`transport` (STT) and forwards them together; the
  same path serves compatible nodes through `handleSaveCompatModel`.
- `open-sse/providers/thinkingLevels.js` auto-merged: upstream's per-model
  Codex registry lookup (`getProviderModels("cx")`) and the new
  `*mimo*v2.5-pro*` pattern land inside the fork's precedence chain
  (explicit user-catalog list → format override → registry/pattern table →
  capability format → default). The v0.5.86 regression test was updated: the
  sibling v2.5-pro now carries upstream's explicit no-`max` entry, so only
  plain `mimo-v2.5` still falls through to the deepseek default.
- `open-sse/providers/pricing.js` keeps the fork's catalog-overlay resolver;
  upstream's free-namespace step (`cline-free/*` → `ZERO_PRICING`) is folded
  into `getHardcodedPricing` as step 2, so a user-catalog price override still
  wins over the hardcoded $0.
- `src/lib/db/repos/usageRepo.js` reconciled: the fork's mask keeps the keyId
  (`sk-***-{keyId}-***`), which hides the machineId while keeping same-instance
  keys in separate buckets — both the fork's #4191 attribution test and
  upstream's new `usage-api-key-attribution` test pass against the single
  masked-key scheme used by the live path, the daily rollup and the lastUsed
  overlay.
- `src/sse/handlers/chat.js` keeps the fork's retry-signal wrapper
  (`withRetrySignal`) and provider-prefix labels while taking upstream's
  `upstreamResponseHeaders` forwarding on the terminal error paths.
- `src/shared/components/UsageStats.js` keeps the fork's Breakdown-tab
  structure (the charts render inside `UsageChart`), so only `UsageChart` got
  upstream's dynamic import; the fork's separate `usage/page.js` Settings tab
  survives.
- `EditCompatibleNodeModal` stays on the fork's explicit type select (which
  covers the anthropic-compatible case) instead of upstream's `isAnthropic`
  prop; upstream's new `ZedAuthModal` branch was added to the provider page.
- Upstream bumped `CODEX_CLI_VERSION` to 0.155.0 (GPT-6 Sol/Luna commit) but
  left `0.154.0` pinned in its own `image-generation` assertions; the constant
  is now exported and the test derives from it, matching the `CLAUDE_CLI_VERSION`
  treatment from v0.5.86.
- Upstream's #4350 name-collision guard (409 on a silent key overwrite) is
  kept; the fork's named-test-key update test now opts in via `overwrite: true`
  and pins the 409 for the unguarded call.
- `tests/__baseline__/providers-baseline.json` regenerated: 88 providers (5 new),
  Codex CLI identity headers now carry `version: 0.155.0`. Upstream test data
  that predates fork changes was realigned: Meta Muse pricing patterns
  (fork `a4465d35`) and the 1M GLM-5.3 window (fork `7807999a`) are the fork's
  intentional values.

# v0.5.86-2 (2026-09-24)

## Features
- **Combos**: new "Auto-switch by context size" toggle (off by default) routes each
  request to the first member whose context window can hold it. A combo with a 200K
  first member and a 1M second sent every prompt to the first regardless of size, so
  a 210K request burned an upstream 400 before advancing. Estimates the prompt
  (CJK-aware, base64 payloads collapsed so a large image isn't counted as text, +15%
  headroom); capability tiers still dominate, non-fitting members stay as last resort

## Fixes
- **Usage**: the Breakdown tab's By Provider chart shows the connection prefix
  instead of the raw generated node id (`openai-compatible-chat-<uuid>`); the
  bucket key stays the raw id so byModel joins keep working
- **Combos**: the Add Model picker lists only a provider's configured models —
  Cline no longer offers its entire account-wide live catalog (hundreds of ids),
  matching the provider page
- **Dashboard**: the Model List card lives on the endpoint page only (the profile
  copy was a leftover from the original move); Local Mode uses the standard card
  header; the provider page drops its duplicate inline Add Model / Fetch Qoder
  Models / Import from /models chips, resurrected by the v0.5.85 merge — the
  Available Models header already carries all three
- **Icons**: card-header icon tiles are centered — the inline-block glyph sat on
  the text baseline, so the line-box strut added ~5px of space below it

# v0.5.86-1 (2026-09-23)

Merged upstream v0.5.86 into the fork. This section includes the full upstream
release notes and the fork-side merge work.

## Features
- **Xiaomi MiMo**: server-assisted desktop login for headless/Docker deployments, five account clusters (cn/sgp/ams/ru/in), and v2.6 pro/flash/pro-ultraspeed models with dual-route (account service vs. cloud API)
- **Claude**: add Claude Opus 5.5 support
- **i18n**: translate React text rewrites via characterData mutation observer

## Fixes
- **Proxy Pools**: keep request headers intact through Vercel/Cloudflare/Deno relays (spreading a `Headers` instance yielded `{}`, dropping auth and content-type)
- **Xiaomi MiMo login**: keep the session in the httpOnly cookie only, require dashboard auth on the proxy branch, and stop forwarding authorization headers upstream

## Fork merge notes
- Conflict resolutions kept both sides: `package.json` / `cli/package.json`
  stay on the fork version (`0.5.86-1`) and `CHANGELOG.md` keeps the fork
  section layout, so upstream's notes are folded into this entry rather than
  kept as a separate `# v0.5.86` heading.
- `open-sse/providers/thinkingLevels.js` auto-merged: upstream's new
  `*mimo*v2.6*` pattern lands in the pattern table while the fork's rewritten
  `getThinkingLevels` (explicit user-catalog list → format override → pattern
  table → capability format → default) is preserved. Added a regression test
  pinning that the v2.6 pattern is still reachable through the fallback branch,
  since a mistake there would silently downgrade the picker to the deepseek
  default (`high|max`).
- `src/dashboardGuard.js` auto-merged: the fork's extracted
  `@/lib/auth/cliToken` import and upstream's new `export { isAuthenticated }`
  (needed by the MiMo login proxy in `src/proxy.js`) coexist.
- Upstream's MiMo account-route work replaces the fork's untouched
  `mimo-x-*-preview` code wholesale: `isPreviewModel`/`PREVIEW_MODELS` become
  `isAccountRoute`/`ACCOUNT_MODELS`, and the executor now falls back to the
  cloud API (sk- key) instead of throwing when no desktop session exists.
- `tests/__baseline__/providers-baseline.json` refreshed for the
  `CLAUDE_CLI_VERSION` bump (2.1.258 → 2.1.280) that flows into the claude
  provider headers.
- Upstream bumped `CLAUDE_CLI_VERSION` but left `2.1.258` pinned in its own
  `claude-cloaking` / `claude-header-forwarding` assertions; both now derive
  from the constant so the next bump can't break them.

# v0.5.85-1 (2026-09-22)

Merged upstream v0.5.85 into the fork. This section includes the full upstream
release notes and the fork-side merge work. The fork's PR #4165 OpenCode
free-tier Responses-tools fix is superseded by upstream's evolved
`opencodeFingerprint.js` (same author, same symptom) — upstream's file wins
wholesale, matching how v0.5.81-1 handled the earlier #4132 fingerprint.

## Features
- **System One**: add `/v1/systemone` decision endpoint for Jev models (OpenCode Zen and OpenRouter lanes), wire into sidebar and Media Providers page with interactive probe testing
- **CLI Tools**: add dynamic configuration, settings APIs, and official logos for Pi, OMP, Crush, ForgeCode, Smelt, and CodeWhale
- **Analytics & Usage**: add Requests mode, provider/model breakdown charts, All Time period filter, and refined overview cards
- **Combos**: add Cursor/Claude Default presets; support bulk select/delete and bulk strategy changes (Fallback / Round Robin / Fusion)
- **Model Capabilities**: expose model capability metadata on `/v1/models` and aggregate capabilities across combo targets
- **OpenCode Zen & MiMo**: add OpenCode Zen (`opencode-zen`) provider with free-tier fingerprint; switch default vision fallback to MiMo V2.6 Flash Free
- **Qoder CN**: add `qoder-cn` provider for qoder.com.cn with OAuth flow, COSY protocol, and CN gateway routing

## Fixes
- **Translator**: map Claude `refusal` stop_reason to `content_filter` and surface explanation; strip replayed reasoning fields for Groq, Mistral, and Cerebras (#4220)
- **Antigravity**: drop requestType `agent` to avoid false 429 `RESOURCE_EXHAUSTED`; separate weekly and short-window (5-hour) quotas and deduplicate dashboard rows
- **Responses API**: report usage on `response.completed` so clients can auto-compact (#3432)
- **Hugging Face**: migrate to Inference Providers router (`router.huggingface.co`), expand image models catalog, and add STT route
- **Qoder**: prevent signed request replay (`403/103 Duplicate request`), handle code 110 billing blocks, and preserve upstream SSE error status
- **Performance**: bound usage `lastUsed` scan to a 2-day window; map large budget tokens to `max` reasoning tier
- **Docker**: publish verified multi-platform images (linux/amd64 and linux/arm64) with configurable apk build mirrors

## Fork merge notes
- The fork's `cloakOpencodeTools` (PR #4165) is replaced by upstream's
  `applyFingerprintTools`: it canonicalises the `bash`/`glob`/`grep`/`read`
  quartet, de-duplicates case variants, appends missing members on every
  Responses request, and restores the caller's original tool spellings on the
  response side. The fork-side tests were updated to the 4-tool expectation.
- Conflict resolutions kept both sides where features coexist:
  `chatCore/sseToJsonHandler.js` + `chatCore/nonStreamingHandler.js` (fork's
  `responseModelOverride` **and** upstream's `toolNameMap`/`restoreToolNames`),
  `usageRepo.js` (fork latency percentiles + cost breakdown + local-day cutoff
  + upstream's 2-day `lastUsed` overlay, `ORDER BY dateKey ASC` and the
  `requests` bucket field alongside the fork's `ttft`/`requestCount`),
  `api/v1/models/route.js` (fork `comboCapabilities`/`comboEffortTiers` + upstream's
  `resolveQoderLiveModels`), `dashboard/combos/page.js` (fork search/sort +
  upstream bulk-select/presets), `UsageChart.js` (fork latency view + upstream
  Requests view), `providers/[id]/page.js` (fork clear-forms + upstream
  Qoder/Cline import buttons) and `capabilities.js` (fork `*qwen3.8*` patterns
  + upstream's `vision` on `*qwen*max*`)
- `Dockerfile` takes upstream's parametric Alpine/NPM mirrors and
  `APP_VERSION` label, dropping the fork's hardcoded CN mirror default
- Registry `opencode.js` keeps the fork's `union-alpha` Messages route and the
  `forceAutoToolChoiceModels` entry for `muse-spark-1.2-contributor-free`
  alongside upstream's `jev-1.13-free` System One lane

# v0.5.81-4 (2026-09-21)

## Fixes
- **OpenCode Free**: Responses requests that carry tools no longer 403 with
  `FreeTierError` — the executor now cloaks the `bash` + `read` decoy tools
  and forces `tool_choice: "auto"` on every Responses request (was: empty tool
  lists only), and `muse-spark-1.2-contributor-free` joins the auto-only
  tool-choice quirk. Based on #4165 by @suryacagur

# v0.5.81-3 (2026-09-21)

## Features
- **API Keys**: per-key model access and usage limits — allowed model patterns
  (exact ids, `oc/*`, `*claude*`) gate routing (403) and `/v1/models`, and a
  Usage Limit selector covers No limit / Token / Request / Token or request.
  The key row shows both counters with progress bars plus reset-usage and
  rotate-key actions (rotation reissues the value on the same record). Enforced
  in chat, embeddings, image, stt, tts, search, fetch and video; unrestricted
  keys keep following the Model List setting. Based on #4073 by @miqonee
- **Usage**: per-API-key attribution keeps the keyId in the mask so keys on one
  instance no longer collapse into a single bucket, and the cost breakdown uses
  per-component rates (input / cached / cache-write / output) instead of a
  blended token share, back-filled for daily rows written before it existed.
  Based on #4216 by @yangwei-x

## Fixes
- **Combo / accounts**: a request-scoped 4xx (context overflow, validation) no
  longer stops the chain — combos advance to the next member again, and
  transient 4xx (408/409/423/425) rotate accounts. Upstream v0.5.81's catch-all
  had suppressed both
- **Providers**: the per-key retry hint no longer wraps the Combo Retries row
  onto a second line (the three fields share the row evenly)

## Improvements
- **API Keys**: unlimited keys skip the per-request counter write — their usage
  stays visible in the Usage dashboard, only the quota counters are untracked

# v0.5.81-2 (2026-09-20)

## Features
- **Providers**: custom provider cards show an OpenAI (white) or Anthropic
  (#e56a4a) API-family chip. It floats in the card's top-right corner with the
  enable toggle bottom-right, so the wider Anthropic chip can no longer squeeze
  the connection count and endpoint badge onto separate lines
- **Providers**: Import Models from /models understands nested payloads — flags
  and limits inside containers (`capabilities.vision`,
  `limits.context_window`, `pricing.input_usd_per_1m`) flatten to dot-paths in
  the field-mapping dropdowns and resolve when the catalog rule is built; price
  aliases score the leaf segment, so per-1K/per-1M and currency markers inside a
  container still apply. The mapping panel also gains a collapsible Raw JSON
  inspector with a model picker and copy button
- **Model Catalog**: Clear is now scope-aware — Clear All / Glob / Exact with
  live counts plus an "Also clear bound patterns" checkbox. Including bound
  patterns unbinds the pinned models back to Automatic (locked models included)
  in one transaction instead of the old delete-every-unused loop
- **Providers**: Combo Retries gains a Retry behaviour selector. "Per member"
  (default, unchanged) tries every key then waits and retries the member; "Per
  key" gives each key its own extra tries before rotating, and the combo
  advances once every key is exhausted

## Fixes
- **Logging**: locked-account and no-credentials errors show the connection
  prefix instead of the generated compatible-node id
  (`anthropic-compatible-<uuid>`) in every handler — chat, stt, tts, image,
  video, embeddings, search, fetch — plus the AUTH console lines and the chat
  `Invalid JSON response` path. Only chat was fixed before; where no credentials
  object exists the prefix is recovered from the connection
- **Console Log**: token-refresh errors stay out of the Requests tab — `❌` lock
  lines are classified as account errors again instead of requests

## Improvements
- **Providers**: importing from /models is much lighter — each model is added
  once, already pinned, instead of add → refetch the whole custom-model list →
  save rule → add again. With capabilities on that is 2 requests per model
  instead of 5
- **Tests**: the unit suite documents that it must run with an isolated
  `DATA_DIR`

# v0.5.81-1 (2026-09-18)

Merged upstream v0.5.81 (plus the post-release changelog header fix) into the
fork. This section includes the full upstream release notes and the fork-side
merge work. The fork's OpenCode Free fingerprint implementation (merged
earlier as #4132) is superseded by upstream's evolved version of the same fix
by the same author — upstream's file wins wholesale.

## Features
- **Xiaomi MiMo**: merge MiMo Desktop support into `xiaomi-mimo` with dual auth
  (API key + Desktop/OAuth session), Preview models support, and
  encrypted-callback OAuth flow
- **Claude Code**: add 1M-context toggle (`[1m]` marker) and drive
  `CLAUDE_CODE_AUTO_COMPACT_WINDOW` directly from the dashboard
- **Models**: add DeepSeek-V4.1-Flash to DeepSeek provider, CodeBuddy-Intl, and
  Ollama (`deepseek-v4.1-flash:cloud`); enable `low`..`max` reasoning effort
  levels and vision capability for DeepSeek-V4.*
- **i18n**: integrate Persian (fa) translation

## Fixes
- **Cursor**: stop AgentService empty turns (`OUT 0`) and silent hangs — fold
  system prompts instead of `custom_system_prompt`, send `ModelDetails`, read
  Composer/Grok `thinking_delta`, ack request-context without echoing MCP tools,
  and reject IDE execs so the model can continue
- **RTK**: for Cursor, compress source-format `tool_result` / `role:tool`
  **before** translation — its translator rewrites those shapes, so
  post-translate compression missed them. Other providers keep the
  post-translate pass unchanged
- **OpenCode / OpenCode Go**: resolve 403 `FreeTierError` and 429 rate limits
  with canonical session format, valid User-Agent, and stable upstream session
  reuse (one long-lived session per downstream identity, evicted by
  `sessionTtlMs`); force stream and declare `forceStream` for free-tier SSE
  aggregation; cloak decoy `bash`/`read` tools, normalize Muse Free tool choice,
  and strip prior reasoning items on Responses models; route Union Alpha via
  Messages API; route every responses-only model (incl. thinking variants) to
  `/responses`
- **Kiro**: preserve underscores in tool names (`mcp__server__tool`) and
  restore client tool names in responses; use neutral placeholder for
  tool-result-only turns; forward tool-result images to OpenAI and Kiro
  upstreams via following user messages
- **Stream**: report aborts after HTTP 200 in-band (per-format error frames:
  OpenAI `data: {"error":…}` + `[DONE]`, Anthropic `event: error`) instead of
  closing silently — merged alongside the fork's first-chunk timeout and
  per-provider timeout overrides
- **Command Code**: preserve images and `reasoning_effort` on `/alpha/generate`;
  retry transient stream errors and avoid fake stop chunks (mid-stream errors
  throw instead of emitting fake content + `finish_reason: "stop"`); add Quota
  Tracker support
- **Zed**: harden OAuth lifecycle (preserve `systemId`, renew proxy timeout),
  support live model resolution, and lower display priority in OAuth list
- **Antigravity**: scope cached thought signatures to model family; strip
  Claude Code billing headers from system prompts; sanitize Hermes system
  identity
- **Codex**: route bare `codex-auto-review` requests to the Codex provider
  (#4135)
- **Auth**: do not cool down an account for request-scoped 4xx errors
- **Usage**: improve DeepSeek credit balance display as currency credit instead
  of 0/total quota bar
- **Model Catalog**: scope synced catalog to gateways (modality keys are now
  `provider:model`, upgrade to catalog format v2 with automatic rebuild of
  older schemas) and declare vision capabilities for DeepSeek V4.1-Flash IDs

## Fork merge notes
- Conflict resolutions kept both sides where features coexist:
  `streamingHandler.js` (first-chunk timeout + per-provider overrides + in-band
  abort frames), `capabilities.js` (resolver `getCapabilities` source used by
  the fork's catalog dashboard + upstream's globalThis catalog source),
  `thinkingUnified.js` (user-catalog `thinkingFormatOverride` + level clamping
  + upstream's commandcode format and `display` preservation), and
  `sync.js` (upstream's v2 build/version gating + fork's
  `getHardcodedCapabilitiesForModel` snapshot so the resolver source is not
  detached during sync)
- `src/lib/modelCatalog/runtime.js` updated for the provider-scoped
  `getCatalogModalities(provider, model)` signature
- Fixed a latent fork bug in `getSyncState()` that referenced an undefined
  `OPENROUTER_CATALOG_URL` (threw on `/api/models/catalog-sync`)
- Test markers whose bugs this merge fixed were flipped from `it.fails` to
  regular tests (tool-result images), and stale upstream expectations aligned
  (`mediaType` on CommandCode image blocks, CommandCode error events now throw)

# v0.5.75-5 (2026-09-18)

## Features
- **Providers**: Import Models from /models gains a search field above the model
  list — filters by id as you type, and All / None apply to the filtered rows,
  so "search then All" selects the matches without touching hidden models

## Fixes
- **Provider Icons**: custom uploaded icons and the generic compatible-node
  icons now render in the usage topology graph, the quota cards, and the model
  picker and detail modals — every surface resolves through one helper
  (uploaded → generic compatible → registry asset) instead of hand-rolled
  pairs, and the graph no longer drops the node's icon version on the way in
- **OpenCode Free**: requests no longer 403 with `FreeTierError` — the upstream
  gate fingerprints the official client on streaming plus the
  {bash, glob, grep, read} tool quartet, so missing tools are appended as no-op
  declarations and non-stream callers ride the forced-SSE path. Sessions now use
  the canonical `ses_` shape with a versioned User-Agent, and prior reasoning
  items are stripped on Muse Spark so `encrypted_content` survives account-pool
  rotation. Based on #4132 by @anojndr (carries the closed #4105 and #4061)

# v0.5.75-4 (2026-09-17)

## Features
- **Providers**: Import Models from /models can now map non-standard payloads
  (context_window, vision, reasoning, input_idr_per_1m, …) into
  provider-scoped catalog rules — fields are auto-detected from the response,
  editable before importing, with per-1K scaling and an editable IDR→USD rate.
  The "Save capabilities to Model Catalog" option is now opt-in (off by
  default). On wide screens the dialog expands sideways with the mapping panel
  beside the model list, and its fields scroll independently instead of the
  whole dialog body

## Fixes
- **Translator**: Claude → OpenAI no longer emits literal `<think>` / `</think>`
  content deltas around reasoning — clients that render `reasoning_content`
  printed the tags as visible text, and adaptive thinking could wrap nothing and
  prepend a bare `<think></think>` pair to every reply at `reasoning_effort >=
  low`. Based on #4063 by @loup-peluso
- **Translator**: OpenAI Responses conversions preserve images returned inside
  tool results — they were JSON-stringified into the `function_call_output`
  instead of entering the visual input path; each image now travels as an
  `input_image` part in a user-role message after its tool output. Based on
  #3867 by @Jordannst
- **Model picker**: searching a provider name (or a compatible node's prefix)
  keeps that provider's full model list instead of showing the provider header
  with no models to pick
- **Model Catalog**: user-defined rows scoped to a compatible node display the
  node's prefix rather than the raw `openai-compatible-chat-<uuid>`

# v0.5.75-3 (2026-09-16)

## Features
- **Providers**: model import now opens a selection dialog with an optional
  provider-scoped capability snapshot into the Model Catalog (pinned via
  `catalogRef`), instead of auto-adding every returned model
- **Providers**: Clear Models offers All / Only-unused — unused means not
  referenced by any combo, alias, mitm target, pricing override, capacity list
  or disabled entry, with locked rows always kept. Non-custom providers gain
  Add / Import (config-gated) / Clear Custom like compatible nodes, and the
  duplicate inline Add Model and provider import chips were removed from the
  model list since the card header already carries them
- **Model Catalog**: User Defined rules can now override thinking — the wire
  format, whether thinking can be disabled, and an explicit level list — and
  the translator honours the format override ahead of the provider registry.
  Entries scoped to a custom node display its prefix instead of the generated
  id, and Clear Unused removes rules that are no longer pinned or referenced,
  previewing the exact entries first
- **Console Log**: combo same-member retry and cooldown waits are marked with
  ↻ plus the attempt count and a humanized wait

## Fixes
- **Usage**: Cached Tokens no longer reads 0 on 7D/30D/60D — the daily rollup
  never accumulated the day-level total, and rows written before the fix now
  fall back to their per-provider sum
- **Providers**: a dangling or data-less Model Catalog pin no longer wipes a
  model's capabilities (vision/reasoning badges and thinking levels
  disappeared); resolution falls back to the normal chain instead. Capabilities
  for compatible nodes also resolve under the display prefix, and the client no
  longer lets a bare model id serve another provider's capabilities
- **Logging**: provider error lines are a single 502/status summary again; full
  stack traces moved to `LOG_LEVEL=debug`

## Improvements
- **Logging**: per-request console lines — request, errors, stream status, token
  refresh, proxy and the auth model lock — show the custom provider prefix when
  available; stored keys keep the raw provider id

# v0.5.75-2 (2026-09-14)

## Features
- **Providers**: custom OpenAI/Anthropic-compatible providers now support uploadable custom icons, shown at the top of the Add/Edit dialogs with centered `40x40` preview and immediate local preview of the just-picked file. PNG, JPEG, WebP, and SVG uploads are auto-converted to bounded WebP and stored under `DATA_DIR/provider-icons/` — never in SQLite or `public/`. Icons move across OpenAI ↔ Anthropic type switches and are removed with their provider.
- **Providers**: Add Custom Provider now saves the optional test API key instead of discarding it. Any non-empty key creates an API-key connection named `test` via `POST /api/providers`; currently validated keys are marked `active`, otherwise `unknown`.
- **Console Log**: add `All | Requests | Token refresh | Errors` tabs using the shared `SegmentedControl` style, with per-tab counts. Tabs overlap, so one line can appear under both `Requests` and `Errors`. Filtering is client-side and applies to buffered and live SSE logs.
- **Console Log**: add active-tab `.txt` download exporting only the selected tab's visible logs as `console-log-<tab>-YYYYMMDD-HHMMSS.txt` in local time.

# v0.5.75-1 (2026-09-11)

Merged upstream v0.5.75 plus the latest post-release changes. This section
includes the full upstream release notes and fork work since `4b20ebff`.

## Features
- **Video**: add OpenRouter and Vertex AI (Veo) video generation on
  `/v1/videos/*` via a provider adapter layer; poll requests resolve their
  provider from `x-connection-id` or `?provider=`
- **Antigravity**: add weekly quota tracking (Gemini weekly / Claude & GPT
  weekly) and free-tier handling from `retrieveUserQuotaSummary` (#3892)
- **Codex**: add GPT Image 2.5, Flare and Sunburst image models with multi-image
  support; add the same ids to the OpenAI catalog
- **Qoder**: surface usage to all clients and stop inlining large attachments —
  images upload through `/api/v2/image/upload` like qodercli, oversized file
  blocks become stubs, and the context tier auto-escalates
- **OpenCode Go**: add newly published models (glm-5.3, kimi-k3,
  deepseek-flash, longcat-2.0, hy4-preview and hy3 on chat/completions;
  qwen3.8-max and qwen3.8-flash on `/messages`; grok-4.6 and gpt-5.6-luna on
  Responses) and list `deepseek-v4.1-flash` first in the catalog
- **CLI tools**: group the model selector by provider with full-text search and
  manual custom model ID entry
- **CodeBuddy-CN**: replace `deepseek-v4-flash` with
  `deepseek-v4.1-flash`
- **Xiaomi MiMo**: merge MiMo Desktop into the existing provider as dual auth.
  API keys keep the cloud models; Desktop/OAuth adds preview models, local
  credential import and weekly account quota tracking. The OAuth flow now
  persists the Desktop pass token and releases completed sessions correctly
- **Claude Code**: replace the ineffective max-context setting with an
  auto-compact window selector and add a 1M-context toggle that appends `[1m]`
  to configured model mappings
- **Combos**: advertise member thinking choices as
  `capabilities.effort_tiers` in `/v1/models` and model info. The Combos page
  can expose the union (default) or intersection of member tiers; requests are
  clamped to the serving member's nearest supported pass-through effort
- **Retries**: Combo Retries now has a per-provider max-backoff setting
  (1–30s, 16s default). Locally generated exponential 429 locks are capped so
  all 10 configured retries can run; exact provider reset times remain uncapped
  and long outages still advance immediately

## Fixes
- **Tools**: scope Claude tool type defaulting to gateways declaring
  `requireClaudeToolType` — the global default broke Anthropic-compatible
  endpoints that accept only the legacy typeless shape (#3905)
- **Claude**: cap re-anchored `cache_control` at the four-marker budget so a
  spent budget no longer returns 400 and triggers full combo failover; wrap
  bare single-object content turns before the mid-conversation-system fold
- **Cline / Airforce**: unwrap the `{"success":true,"data":…}` envelope on
  non-stream chat completions (#3644); add the live Cline/ClinePass model
  catalog and refresh Airforce free models
- **Cline**: stop `workos:`-prefixing ClinePass API keys (401 on every request,
  #2333) and add ClinePass token refresh
- **Kiro**: never send a top-level `systemPrompt` (`400 REQUEST_BODY_INVALID`)
  and route requests through current runtime surfaces (#3776)
- **Codex**: strip Unicode-property tool schema patterns rejected by the
  validator (#3922); restore the `Version` header and single-source the CLI
  version
- **DeepSeek**: preserve Anthropic-only tool types when forwarding to
  `/anthropic/v1/messages`
- **Qoder**: remove Responses usage plumbing from shared translator/handler
  code after it changed token accounting for providers other than Qoder
- **Antigravity**: normalize contents and handle intermediate tool responses;
  protect OAuth token refresh from Google anti-abuse rate limits (#3813)
- **Providers**: clear stale connection health state (`modelLock_*`,
  `backoffLevel`, `rateLimitedUntil`, `errorCode`) after successful validation
  (#3810, #3830); remove the duplicate `qwen` provider that shadowed
  `alims-intl`
- **Video / Vertex**: reject job ids and model ids that would escape the request
  URL path (SSRF)
- **Usage**: parse the Fable weekly limit from `limits[]` instead of fabricating
  a row (#3847)
- **Auth**: set a 24-hour `maxAge` on the dashboard session cookie
- **Model catalog**: assigned OpenRouter and custom model patterns stopped
  applying after restart because Next bundled startup instrumentation and API
  consumers as separate module instances. Capability and pricing resolvers now
  use process-global symbol keys, with a cold-start persistence regression test
- **Retries**: persisted exponential 429 backoff could exceed the retry wait cap
  after restart, making enabled custom-provider retries appear disabled. Startup
  now resets accumulated backoff once per process while preserving active locks
  and cleaning expired ones

## Fork Notes
- Kept the fork's `@raruu/9router` CLI identity and compatible-provider icon
  resolver while taking upstream's `0.5.75` package, Xiaomi MiMo and provider
  page changes
- Upstream's validation-time stale-health cleanup complements the fork's
  startup retry reset: explicit successful validation clears all health state,
  while restart resets only accumulated backoff and preserves active locks
- Fork-only catalog patterns, combo effort tiers, provider retries/timeouts,
  model exposure, compatible-node migration, latency/usage views and SQLite
  persistence remain in place

# v0.5.69-4 (2026-09-10)

## Features
- **Models**: per-provider combo retries — when a member fails with a transient
  error (rate limit, overloaded, network), the same member is retried a few
  times before falling through to the next provider. Off by default; enable per
  provider on the new Retries card with 1–10 extra tries. Waits out short
  lockouts (up to 30s per retry); longer outages skip to the next member
  immediately, and auth/quota/bad-request failures still advance at once
- **Models**: switching a custom provider between OpenAI and Anthropic type now
  migrates everything tied to the old id — usage history (no more ghost
  provider rows; daily aggregates re-keyed with merging), timeouts, retries,
  combo members, capacity-adapter lists, pricing overrides and mitmAlias
  targets — and refreshes the pricing/catalog caches the move bypasses

# v0.5.69-3 (2026-09-10)

## Features
- **Models**: custom compatible nodes can switch between OpenAI and Anthropic
  type in Edit — a transactional migration moves the node to a new prefixed id
  with connections, custom models, aliases, disabled entries and provider-keyed
  settings following it. Add Model and Import moved into the Available Models
  card header as same-size buttons, and the Edit dialog was re-laid out with
  Save/Cancel pinned in the footer, two-column fields and a collapsible
  connection check, so no scrolling is needed to save
- **Models**: Clear models on custom providers removes non-locked custom models
  plus aliases behind a confirm, strips the members from affected combos and
  reports counts. Custom rows have a lock toggle that guards bulk clear only.
  Every model/alias row deletion checks combo usage first — instant when unused,
  otherwise a confirm naming the combos with member stripping (emptied combos
  are kept). Adding providers is a single unified Add Compatible dialog with a
  Provider Type select
- **Models**: combo member rows (including the Edit Combo dialog) and Available
  Models chips show the full per-capability colored badges instead of muted or
  missing icons
- **Models**: per-provider chat timeout overrides (connect, first token, stall)
  on the provider detail page, in seconds with empty meaning the global
  default. Combo members resolve their own provider's values. The first-token
  timeout is now enforced (200s default, previously dormant), and the global
  env vars are documented in `.env.example`

# v0.5.69-2 (2026-09-09)

## Features
- **Models**: new Model Catalog dashboard (`/dashboard/model-catalog`, in the
  sidebar) with User Defined, OpenRouter and Hardcoded sections. User rules are
  exact or glob patterns with per-pattern capabilities, token limits and
  pricing; a source priority setting picks whether user rules fall through to
  OpenRouter or hardcoded metadata first. 
- **Models**: the Profile Model List exposure setting (Combos + Models /
  Combos only / Models only) is now also on `/dashboard/endpoint`.
- **Models**: Combo Info member `Caps` shows the full shared capability badges,
  covering every enabled capability

# v0.5.69-1 (2026-09-05)

Merged upstream v0.5.69 — see that section below for the full upstream
changelog (GPT 6.0 Astra, the OpenCode Go executor and quota tracking, Gemini
`thoughtSignature` replay, the Qoder catalog refresh, cowork-mcp SSRF guard,
and more).

## Fork notes
- **Streaming**: upstream threads `credentials` through the SSE transform to
  scope the new Gemini `thoughtSignature` store by session, taking the same
  positional slot our `comboNameInResponse` rewrite uses. Both are kept —
  `createSSETransformStreamWithLogger` now ends `…, customToolNames,
  credentials, responseModelOverride`, so thought-signature replay and combo
  naming work together instead of one silently eating the other's argument
- **Antigravity**: upstream's own take on the refresh pacing we merged in
  0.5.65-3 supersedes ours — same jittered sequential queue, but the delay is
  skipped after the last account, `SENSITIVE_PROVIDERS` is a module-level Set,
  and the sleep is injectable for tests. The scheduler's info/debug lines are
  gone with it (upstream trimmed them as noise), and the fake-timer workaround
  our test needed is no longer necessary
- **Docker**: upstream's switch to Chinese mirrors (aliyun apk, npmmirror
  registry) is deliberately not taken — we keep `dl-cdn.alpinelinux.org`, the
  default registry and the `--mount=type=cache` npm cache so image builds stay
  portable and incremental
- Fork-only work carried through the merge unchanged: latency tracking and
  chart, the model/combo info modal and `/api/models/detail`,
  `comboNameInResponse`, combo capability inheritance and limit strategy, the
  model-exposure setting, the observability show-bodies toggle, the
  `max_input/output_tokens` aliases, and `@raruu/9router` packaging

# v0.5.65-3 (2026-09-05)

## Features
- **Usage**: new "Show request bodies" toggle in Settings → Observability.
  Request details always rendered `{"redacted": true}` in every payload section:
  the details endpoint strips request/response bodies by default so a shared
  dashboard cannot be used to read conversations. `observabilityShowBodies`
  (default off, and it fails closed when settings cannot be read) lifts the
  redaction, and redacted sections now say where the switch lives. Storage is
  unchanged — bodies were always persisted
- **Models**: `/v1/models` and `/v1/models/{id}` also emit `max_input_tokens`
  and `max_output_tokens` alongside `context_length` / `max_completion_tokens`,
  for combos and provider models alike, so clients that only look for the
  explicit token names stop guessing the window from the model name

## Fixes
- **Antigravity**: multi-account background refreshes burst Google's Cloud Code
  endpoints from one IP, tripping anti-abuse shadow-restriction and repeated
  `onboardUser … no project_id` failures. Refresh is now a sequential queue with
  jittered pacing (`BG_REFRESH_GOOGLE_DELAY_MS`, 12s for antigravity/gemini-cli;
  `BG_REFRESH_DELAY_MS`, 1.5s otherwise), project ids resolve lazily on the
  request that needs one (`EAGER_PROJECT_ID_REFRESH=true` restores the old
  behaviour), and `onboardUser` retries drop 5→2 with a 12s jittered backoff
  (`ONBOARD_MAX_ATTEMPTS`, `ONBOARD_RETRY_DELAY_MS`). Refresh logs now name the
  account. Based on #3813 by @hifzi
- **Translator**: a `tool_result` / `role:"tool"` entry that arrived with no id
  was copied through as `tool_use_id: undefined`, so Anthropic rejected the
  request with `tool_result.tool_use_id: Field required` — the repair only
  covered malformed ids, not absent ones — and the missing-result fixup then
  spliced an empty duplicate beside the real result. The id is recovered by
  pairing with the oldest unanswered tool call from the preceding assistant
  turn, in the shared normalization pass, so claude, gemini, kiro and cursor
  all benefit. Based on #3369 by @ntdatt812
- **Fallback**: AiHubMix's free-tier refusal ("to prevent abuse … can only try
  10 times") was not a rotation trigger, so the request failed instead of
  backing off to the next account. Based on #3608 by @hussainbiedouh

# v0.5.65-2 (2026-09-04)

## Features
- **Combos**: sort the combo list by name, created date or last updated, and
  filter it from the header search box. The choice persists per browser
- **Combos**: new `comboLimitStrategy` setting picks whether a combo advertises
  its largest (default) or smallest member's context window and max output on
  `/v1/models` and in model info. Limits only — capability flags still union, so
  a text-only member cannot erase a multimodal one's vision. Advertised only:
  requests still clamp to the member that served them

## Fixes
- **Usage**: the Details tab recorded nothing whenever `ENABLE_REQUEST_LOGS` was
  set. It sat at the top of the observability precedence chain and returned early
  whenever it was merely defined, so the `false` shipped in `.env.example`
  disabled request-detail capture and left `OBSERVABILITY_ENABLED` and the
  Profile toggle as dead letters. That variable belongs to the open-sse file
  logger and is no longer read here. The same defect hid all four
  `OBSERVABILITY_MAX_*` vars
- **Usage**: request details are kept for 60 days instead of the newest 1000
  rows, so the Details window matches Overview's 60D filter. Shares Overview's
  local-midnight cutoff, with a 20k row ceiling as a backstop
  (`observabilityRetentionDays`, `OBSERVABILITY_RETENTION_DAYS`)
- **Models**: custom OpenAI/Anthropic-compatible nodes showed a two-letter text
  badge in model info instead of an icon — their ids carry a generated uuid, so
  the `/providers/{id}.png` lookup always 404'd. They now use the existing
  chat-completions, responses and messages icons, the subtitle shows the node's
  display name instead of the raw id, and the icon is centered against the
  two-line title

## Improvements
- **Models**: one resolver now handles compatible-provider icons for the
  providers list, the provider detail header and model info, and honours the
  session 404 cache so a missing asset degrades to text once

# v0.5.65-1 (2026-09-03)

Merged upstream v0.5.65 — see that section below for the full upstream
changelog (Gemini 3.8 Flash, Claude Fable 5.1, SSRF hardening, the `[1m]`
model-marker fix, Groq quota tracking, and more).

## Fork notes
- **Antigravity**: our 2.5.5 IDE fingerprint is superseded by upstream's
  2.11.0, which the MITM identity override and its new test already assume
- **Models**: Muse Spark capabilities now resolve through upstream's
  `*muse*spark*` pattern, which declares vision and covers every future
  variant. It claims the whole family, so the extra video/audio/search flags
  and the no-disable thinking clamp our own pattern carried are gone; Muse
  Glimmer, the generic `*muse*` fallback and all Muse pricing are unchanged
- Fork-only work carried through the merge unchanged: latency tracking and
  chart, the latency model filter, the model/combo info modal and
  `/api/models/detail`, `comboNameInResponse`, combo capability inheritance,
  the model-exposure setting, and `@raruu/9router` packaging
# v0.5.69 (2026-09-05)

## Features
- **Codex**: add GPT 6.0 Astra (`gpt-6-astra`) with vision, thinking and search capabilities
- **Usage**: add Claude Fable quota tracker support with weekly window normalization (`weekly fable (7d)`)
- **Dashboard**: group Antigravity Gemini and Claude quotas in Quota Tracker, prune stale hidden keys
- **OpenCode Go**: add `muse-spark-1.3-contributor` model and support parallel tool calls on Responses path (#3819)
- **Providers & Models**: align CodeBuddy-CN catalog/capabilities with server config; add GPT-5.6 Sol, Terra, Luna image aliases on Codex (#3806); refresh Qoder catalog with capability mapping and image pass-through
- **CLI tools**: replace Copilot MITM with VS Code extension setup guide
- **Gemini**: persist and replay `thoughtSignature` scoped by session namespace

## Fixes
- **Claude**: normalize adaptive auto effort (`output_config.effort`) (#3792)
- **Antigravity**: prevent Google anti-abuse rate limits during multi-account refresh (#3813)
- **Anthropic-compatible**: forward Claude beta flags to nodes fronting Anthropic (#3797)
- **Dashboard**: dynamic mode label for local/remote detection (#3801)
- **Codex**: format reset credit API errors cleanly (#3778)
- **Security**: guard cowork MCP tools probe against SSRF (#3783)
- **OpenCode Go**: track OpenCode Go quota (#3791) and send stable session headers (#3800)
- **Logger**: suppress noisy background token refresh logs
- **CLI**: export packed `.tgz` directly into workspace root instead of parent directory

# v0.5.65 (2026-09-03)

## Features
- **Fetch**: add Ollama Cloud web fetch provider
- **Gemini / Antigravity**: add Gemini 3.8 Flash support and bump IDE fingerprint to 2.11.0
- **Claude**: add Claude Fable 5.1 support (adaptive thinking with `output_config.effort`), bump Claude Code fingerprint to 2.1.258 for new-model access
- **Providers**: add client-side status filter (All / Active / Inactive / No connection) on the Providers dashboard; add max height and scroll for connection list
- **Providers & Models**: streamline tokenrouter model catalog down to 22 flagship/newest models and add missing provider icons; refresh Codebuddy-CN catalog (add hy4-preview/hy3/glm-5.3/kimi-k3-1, drop EOL glm-5.0/glm-4.7)
- **Models**: capability toggles (vision, reasoning) when adding custom models with upsert and live caps refresh
- **CLI tools**: support saving and managing custom API key presets
- **Quota**: add usage and rate-limit tracking for Groq via `x-ratelimit-*` headers
- **i18n**: complete Indonesian translation (1391 keys)

## Fixes
- **Security**: close SSRF guard bypasses in `ssrfGuard.js` (alternate IPv6 encodings, hostname trailing dots, wildcard DNS resolution check, safe redirect handling) (#3714)
- **Model markers**: strip the `[1m]` context marker Claude Code appends to model names (`claude-opus-5[1m]`) preventing model resolution failures (#3690)
- **Claude**: drop `server_tool_use` blocks carrying foreign IDs to avoid Anthropic 400 rejections; never anchor cache breakpoints on `defer_loading` tools (#3567)
- **Antigravity**: strike-break optimistic quota readings that keep 429ing by blocking the connection+model pair for 15m after 3 strikes (#3681); preserve client identity on model catalog requests (#3414)
- **Auth**: protect root `/responses` rewrite requiring API key validation in dashboardGuard
- **Chat & Docker**: return 503 Service Unavailable when all credentials are rate-limited; explicitly bundle `node-machine-id` into standalone Docker runtime image
- **OpenCode**: route Muse Spark models to `/zen/v1/responses` and declare vision support; filter inactive free model
- **Kiro**: preserve inline images as OpenAI-compatible `image_url` parts in OpenAI MITM; remove redundant top-level `systemPrompt` from payload
- **Usage**: read Responses-shape `cached_tokens` in `extractUsageFromResponse` for non-streaming traffic
- **Models**: support single model lookup with provider-prefixed IDs (e.g. `cc/claude-sonnet-5`)
- **Translator**: route Gemini thinking through `reasoning_effort` on OpenAI-compatible wire; convert `prefixItems` and ensure array items in Gemini schema sanitizer
- **UI**: apply persisted theme before first paint to prevent flash on reload; translate combo vision adapter label

# v0.5.59-4 (2026-09-03)

## Features
- **Usage**: a model filter on the latency chart, next to the Live toggle in
  Latency view. Hidden models drop out before the axis is derived, so hiding a
  slow outlier rescales the chart instead of leaving it stretched. Clear and
  Select all act on the current search result, Reset restores everything, and
  the hidden set persists across reloads
- **Combos / Providers**: an eye button beside Copy on combo cards, combo
  member rows and provider model rows opens a read-only info modal — context
  window, max output, all fifteen capability flags, thinking format and levels,
  estimated per-1M-token pricing, and for combos the merged limits plus a
  per-member breakdown. Backed by a new `/api/models/detail` endpoint, which
  resolves the routing alias to a provider id and reads the synced models.dev
  catalog and your pricing overrides server-side. Unresolvable combo members
  are flagged rather than dropped

## Fixes
- **Usage**: the latency chart listed models you last used yesterday. Latency
  aggregation resolved its own period window, so "today" meant a rolling 24
  hours there while the usage table cut at local midnight — a model kept its
  bar after its table row had gone. Both now share one cutoff, which also
  corrects the model table's latency columns, previously computed over the
  wider window

# v0.5.59-3 (2026-09-02)

## Features
- **Combos**: new `comboNameInResponse` setting echoes the combo you requested
  in the response `model` field instead of the member that served it —
  `"model": "qwen-3.8"` rather than `"model": "qwen3.8-flash-free"`. Off by
  default, toggled on the combos page. Covers non-streaming, streaming
  (translated and passthrough) and forced SSE→JSON responses across the
  OpenAI, Claude and Gemini shapes; only a model field that already exists is
  rewritten, never added, so no response gains a field it didn't have. Nested
  combos resolve to the outermost name. Usage tracking, request details and
  logs keep the real member
- **Usage**: Live toggle and a manual refresh button on the usage chart.
  Pausing closes the stats stream so the server stops recalculating, and the
  refresh button still works while paused. The choice persists across reloads

## Fixes
- **Usage**: the token/cost chart replayed its entrance animation from zero on
  every realtime update — each refetch raised the loading flag, which swapped
  the chart for a placeholder and unmounted it, resetting the previous-points
  ref the animation interpolates from. Only the first load unmounts now
- **Usage**: the latency chart identified custom provider nodes by their raw
  node uuid (`claude-opus-5 (openai-compatible-chat-007fabcf-…)`) and now
  shows the routing prefix (`claude-opus-5 (my-router)`) on the axis, tooltip
  and low-volume table. The aggregation key is unchanged, so the model
  table's latency columns still resolve

## Improvements
- **Combos**: capacity adapter pools are edited through the same modal as
  combos — static chips, a fallback/round-robin selector in place of the
  toggle, and no per-chip reorder/remove buttons. Models past the third are
  now reachable at all, having been unreachable behind the truncated chip list

# v0.5.59-2 (2026-09-02)

## Features
- **Usage**: latency tracking end to end — `ttft` and `totalLatency` columns
  on `usageHistory` (schema v2), backfilled from `requestDetails` (v3,
  idempotent), P50/P95 columns across the model/provider/account/endpoint
  tables, and a horizontal log-scale P50→P95 range chart with a TTFT/Total
  toggle. Low-volume models filtered, sorted by P95 descending.
  Based on #3255 by @rusak47
- **Antigravity**: IDE fingerprint bumped to 2.5.5. Based on #3320 by @FerryAr

## Fixes
- **Usage**: dashboard stats refresh in real time — the SSE stream merged only
  `activeRequests`/`recentRequests`, so totals sat stale until the period was
  switched. The stream is now period-scoped and pushes full snapshots, with an
  AbortController cancelling a losing in-flight REST fetch.
  Based on #3388 by @ndhao164
- **Usage**: Anthropic-shaped usage counted as zero in Today/24h stats —
  `getUsageStats` read only `prompt_tokens`/`completion_tokens` and now
  prefers the normalized columns (#3388)
- **Usage**: the latency chart was aggregated over all time regardless of the
  selected period — the SSE handler called `getUsageStats()` with no argument,
  so `latencyByModel` ignored the range

## Improvements
- **Perf**: the usage stats stream closes while the browser tab is hidden and
  reopens on return, showing the refresh indicator until the fresh snapshot
  lands. Closing triggers the stream's `cancel()`, so the server stops the
  full-stats recalc and its latency query instead of the client discarding it

# v0.5.59-1 (2026-09-01)

## Features
- **Models**: combo entries in `/v1/models` inherit capabilities and limits
  from their members instead of shipping as bare ids — clients previously
  guessed the context window from the combo name, and guessed high. Members
  resolve back to provider ids (connection prefix, static alias or raw id)
  and nested combos resolve recursively. The merge is optimistic: booleans
  OR, limits take the maximum, thinking ranges union — so a combo advertises
  its best member rather than being capped by the smallest fallback
- **Models**: new `modelsExposure` setting (`all` | `combos` | `models`)
  controls what `GET /v1/models` advertises, exposed on the profile page.
  Applies to the default LLM list only — `/v1/models/{kind}` still returns
  everything, so narrowing the chat catalog never drops tts/image/embedding
  ids
- **Capabilities**: Qwen3.8 family — `qwen3.8-max` is multimodal
  (vision/video, 1M context) and is ordered ahead of the text-only
  `*qwen*max*` catch-all; the 2.4T open model stays text-only at 262k
- **Capabilities**: Meta Muse — `muse-spark` (vision/video/audio/search, 1M
  context, always reasons so thinking cannot be disabled), `muse-glimmer`
  and a `*muse*` fallback at 128k; every `muse-spark-1.2` variant (plain /
  contributor / free, prefixed or not) pinned to the 1M window
- **Capabilities**: `step-3.7` gains vision and video input with a 262k
  window, ahead of the generic `*step-*` pattern
- **Pricing**: canonical provider-agnostic rates for the Qwen 3.5/3.6/3.7/3.8
  families; coder-plus/coder-flash repriced down to 0.65/3.25 and 0.195/0.975 per 1M

## Fixes
- **Capabilities**: GLM-5.2 and GLM-5.3 context window corrected 200k → 1M

# v0.5.59 (2026-08-29)

## Features
- **Search**: new web search providers — Antigravity (Google Search grounding
  on the existing OAuth account pool, citations keyed and merged by URL) and
  Xquik (X search with `x-api-key` auth, cursor pagination, credit-based
  usage), both on `POST /v1/search`. Based on #3437 by @Nautilaceae
- **Search**: ollama-search and zai-search borrow a chat provider's API key
  instead of requiring their own connection, driven by a new
  `credentialFallback` registry field. zai-search later folded into the `glm`
  provider itself so the web search page shows the shared connection
- **Models**: daily background sync of model capabilities from models.dev —
  modalities keyed by model id (majority of sources must declare one),
  context/output limits keyed by provider + model, strictly additive and
  sitting below the hand-written tables. ETag + mtime cache, 60s startup
  delay, `MODEL_CATALOG_SYNC=off` to disable
- **Models**: add GLM-5.3-Flash (1M context, natively multimodal), DeepSeek
  V4 Vision, Grok 4.5/4.6 (500k context); correct glm-4.6v/4.5v video input
  and output limits, backfill glm-4.6v on glm-cn
- **Usage**: show the Zed plan quota on the dashboard — plan, edit
  predictions, hosted model requests and billing-cycle reset; unlimited rows
  render as "N used · Unlimited"
- **Usage**: track GPT-5.3-Codex-Spark quota windows (spark_session /
  spark_weekly) from the Codex usage response (#3431)
- **Antigravity**: quota-aware routing — on 409/429 fetch live quota for the
  exact per-model resetAt and skip only the exhausted account/model pair;
  report the earliest reset when every account is blocked (#3561)
- **Antigravity**: map image `size` to the aspect-ratio model suffix (-WxH);
  add the Gemini 3.7 Flash tiers to MITM defaultModels so they show up in
  the dashboard model-mapping table
- **Dashboard**: bulk import Grok CLI accounts from JSON — paste an array or
  drag-drop multiple .json files, all OAuth connections created in a single
  call, mirroring the codex flow
- **CLI tools**: endpoint presets shared across every tool card through one
  live-resyncing store, instead of per-card localStorage copies that never
  saw each other's saved endpoints
- **Token Saver**: configurable compression timeout (`headroomTimeoutMs`) —
  the fixed 3000 ms made busy machines time out and send inconsistently
  compressed bodies, hurting prompt caching
- **i18n**: pt-BR expanded to 1132 terms

## Fixes
- **Claude Code**: add Claude Fable 5.1 and advertise Claude Code 2.1.258 in
  both the request header and billing identity; use its permanent adaptive-thinking
  mode with `output_config.effort`
- **Stream**: record usage when a client closes on the terminal event — the
  Responses API has no [DONE] sentinel, so codex closed the socket on
  `response.completed` and cancelled the reader before flush() ran its usage
  side effects; the tail now lives in a once-guarded finalizeStream(). Also
  stop logging a disconnect for every completed Responses call
- **Stream**: parse the trailing NDJSON line an Ollama stream leaves behind
  without a closing newline — the final chunk carrying `done_reason` and the
  token counts was dropped
- **Session**: read the Claude Code session id from the
  `x-claude-code-session-id` header — `metadata.user_id` is dropped by
  Responses translation, splitting one conversation across several
  `prompt_cache_key` values and missing the upstream prefix cache
- **Usage**: preserve nested `cached_tokens` — the top-level-only read
  persisted `cached_tokens: 0` for every Responses-format provider (codex,
  grok-cli, …), billing cache hits at the full input rate
- **Usage**: GLM quotas accept CREDIT_LIMIT plans and multi-interval windows
  (5h session / 7d weekly) instead of overwriting a single "session" key
- **Models**: the catalog sync no longer erases its own output — deltas were
  measured against the previous run's writes (the second run cut `providers`
  from 20 entries to 5); one vote per provider in the modality tally, ETag
  restored from file on startup, and the worker thread dropped after the
  bundler rewrote its path into a module-not-found error
- **Executor**: CommandCode returns errors as a `type:"error"` event inside
  an HTTP 200 NDJSON stream — peek the first events before committing, abort
  and return a real 4xx/5xx so combo/account fallback triggers instead of
  streaming the error text as content
- **Search**: scope failure locks on the credential-fallback path — a failing
  search locked `modelLock___all` and took the shared glm key offline for
  chat as well; locks are now attributed to the connection's owner and
  scoped to `websearch:<provider>`
- **Providers**: connection tests get a 15s AbortSignal timeout instead of
  hanging and exhausting the browser socket pool; guard undefined provider
  names on the providers page
- **Antigravity**: sanitize competing-client branding via a config-driven
  rule table (Zed's Claude-agent prompt, opencode → antigravity) — upstream
  answers 429 Quota Exhausted. Applied in the executor so the shared
  openai-to-gemini translator leaves gemini/vertex/zed untouched
- **MiniMax**: preserve images on the sourceFormat-matched OpenAI transport
  — MiniMax-M3 resolved a Claude-shaped body posted to the OpenAI endpoint,
  silently dropping `image_url` blocks (#3418)
- **Claude**: decloak tool names in same-format streaming passthrough —
  OAuth-cloaked names (CLAUDE_TOOL_SUFFIX) leaked to the client and every
  tool call was rejected as unknown
- **Tools**: default a missing `tools[].type` to "custom" on Claude-format
  requests — strict Anthropic-compatible gateways (MiniMax) reject the
  request with 400 otherwise
- **Translator**: zai thinkingFormat sends the top-level `reasoning_effort`
  object GLM-5.2+ requires — every GLM-5.x request ran at the model default
  (max); gated on GLM-5.2+ since older GLM does not read it (#2721)
- **RTK**: system prompt injection matches each target wire format
  (Chat/Responses/Claude/Gemini/Kiro) and is exact-idempotent across retries,
  so distinct prompts sharing a long prefix are no longer collapsed (#3202).
  Also set the diagnostic before the silent null return on Responses
  translation failure so the panel is no longer blank
- **OpenCode**: route muse-spark through /zen/v1/responses (it 500s on
  chat/completions), normalizing the Chat fields the Responses API rejects
  and clamping max/ultra effort to xhigh
- **CLI**: install better-sqlite3 without build tools on Node 22+ (N-API
  13.0.3 ships per-platform prebuilds, `--ignore-scripts` skips the implicit
  node-gyp build); Node < 22 stays on 12.6.2, working installs untouched
- **CLI tools**: send the API key Codex actually reads —
  `[model_providers.9router.http_headers]` instead of auth.json (which left
  every request 401 and clobbered an existing ChatGPT login); subagent model
  moved to `agents.default_subagent_model`
- **OAuth**: refresh Cline tokens with the extension JSON contract
- **Dashboard**: clamp the API key mask length — keys shorter than 8 chars
  threw RangeError and crashed the media-provider detail page
- **UI**: wait for the Material Symbols font itself before revealing icons —
  `document.fonts.ready` resolved before the 4MB woff2 even started loading,
  leaving icons blank until a second load

# v0.5.55 (2026-08-14)

## Features
- **Auth**: native SAML 2.0 SSO alongside OIDC — AuthnRequest generation, ACS
  assertion handling, SP metadata export, admin config test, replay-protected
  via a `saml_state` cookie matched against `InResponseTo`
- **Providers**: add Alibaba Token Plan (`token-plan.ap-southeast-1`) — the
  fourth Alibaba key type, Singapore-only and OpenAI-compatible transport only
- **Providers**: add `glm-5.3` to GLM Coding and GLM (China)
- **Providers**: Kimchi accepts API keys as well as OAuth (dual auth), with a
  working Test Connection for both modes
- **Antigravity**: add Gemini 3.7 Flash and its tiered high/medium/low variants
  (also in the Gemini registry) with pricing and quota tracking
- **TTS**: add Fish Audio — model id travels in an HTTP `model` header, voice
  is a `reference_id` (preset or cloned voice model)
- **OpenCode-Go**: route by request format via declared transports instead of
  forcing every client into `/messages` — Codex/OpenAI clients no longer pay a
  lossy Responses→OpenAI→Claude double translation. Per-model `supportedFormats`
  guard; the bespoke executor is gone (its shared `_lastModel` cache could cross
  auth headers between concurrent requests)
- **Usage**: dedup + cache Claude quota calls (120s TTL keyed by access token,
  in-flight promise dedup, last-good read on soft failure) to stop multiple
  tabs tripping 429; manual refresh (↻) sends `force=1` to bypass the cache

## Fixes
- **Docker**: ship `sql.js` in the image so the pure-JS DB fallback can start —
  file tracing carried the package's JS without `dist/sql-wasm.wasm`, so a
  container with no native driver aborted with ENOENT and never got a database
  (#3248)
- **Usage**: read Gemini `usageMetadata` out of the antigravity `{ response }`
  envelope — every non-streaming antigravity request logged `IN 0 | OUT 0`
  (#3260)
- **Claude**: re-anchor passthrough cache breakpoints — the client's own
  `cache_control` markers point at pre-normalization offsets, so the tail was
  re-cached every request. Last system block and last tool pinned at 1h TTL,
  last assistant turn at 5m, mid-conversation system messages folded into the
  neighbouring user turn instead of hoisted into `body.system`
- **Combos**: detect images from Hermes and attachment payloads (`images[]`,
  `experimental_attachments`, message-level `image_url`/`audio_url`, inline
  `data:` URIs) so the Vision Adapter auto-switch fires for Hermes/Ollama/
  Vercel AI SDK shapes
- **Kiro**: intercept chat via `x-amz-target` — Kiro IDE 1.0.228+ moved
  `GenerateAssistantResponse` to `POST /` + header, bypassing MITM. Also emit
  the now-mandatory initial-response frame and map the `auto` model slot
- **Kiro**: report real output tokens and stop discarding usable turns
- **Qoder**: detect billing blocks at stream start and return a synthetic 403
  so combo/account fallback triggers instead of leaking the error into chat
- **Antigravity**: strip competitive system prompts (Zed IDE's Claude-agent
  prompt) that Antigravity flags with a 429 Quota Exhausted
- **OpenCode**: send the official client fingerprint on free-tier requests so
  the Console stops classifying traffic as unidentified and rate-limiting it;
  session id resolves conversation-stable to preserve prompt caching
- **Responses**: don't close the message on an empty `tool_calls` array — some
  providers attach one to every chunk, and the truthy check ended the message
  on the first content token (#3234)
- **Translator**: preserve `prompt_cache_key` when converting chat to responses
- **Models**: expose snake_case token limits on `/v1/models`
- **Combos**: strip `stream_options` from the Fusion panel fan-out to avoid a
  DeepSeek 400 (#3024); raise the dashboard model-test probe budget to 1024 and
  soft-pass reasoning-only responses (#3010)
- **Headroom**: the toggle reflects the `headroomEnabled` setting even when the
  proxy is down — it previously showed OFF while the engine kept calling
  `/v1/compress`; proxy status stays visible via the status chip
- **Hermes**: add the `api_key` parameter to the model block in YAML config
- **Providers**: add llm7 to provider test support

## Docs
- **i18n**: add Spanish, French, and Brazilian Portuguese README translations

## Security
- **Real IP**: `x-9r-real-ip` and the Host fallback were trusted from
  client-controlled headers whenever `custom-server.js` was not in the request
  path (`npm run start`, `start:bun`), letting a remote caller pose as local to
  skip API key auth and reach `LOCAL_ONLY_PATHS` (`/api/mcp/*`,
  `/api/tunnel/enable`, `/api/auth/reset-password`). The server now stamps a
  per-process `x-9r-peer-token` on every request it sanitizes and only trusts
  `x-9r-real-ip` behind it — falling back to Host in development and failing
  closed in production (GHSA-pjm4-8fpg-f9p6). Also fixes IPv6 loopback
  detection (`::1`, `::ffff:127.0.0.1`) and routes `npm run start` /
  `start:bun` through `custom-server.js`
- **Search**: `resolveBaseUrl()` rejects client-supplied non-public baseUrls
  (SSRF guard on `/v1/search`)
- **Login**: fresh-install remote login with the default password returns 403
  without issuing a JWT
- **Usage**: `/api/usage/request-details` redacts request/response payloads

# v0.5.50 (2026-08-05)

## Features
- **Providers**: add TokenRouter (300+ models via OpenAI-compatible gateway) with
  exact per-model pricing for 110 models and `reasoning_effort` thinking config
- **Providers**: add Self-hosted STT / TTS / Embedding — point 9Router at your own
  OpenAI-compatible speech and embedding servers (whisper.cpp, faster-whisper,
  Kokoro-FastAPI, llama-server, vLLM, Infinity). Unlike the named cloud providers
  these read `baseUrl` per connection, so one provider can front several machines
- **Combos**: default-enable vision/audio capacity adapter (auto-routes to a
  vision/audio-capable model when the target lacks that capability, falling back
  to `oc/mimo-v2.5-free`), wired into chat handler routing
- **Endpoint**: auto-provision a "Default Key" for first-time users so `/v1`
  works without a manual dashboard step
- **Codex**: support GPT-5.6 Max/Ultra reasoning-level overrides (cx/ routes only)
- **Qoder**: support PAT (Personal Access Token) connections end-to-end, alongside
  OAuth device flow
- **CLI tools**: add OpenDesign (manalkaff/opendesign) support
- **Headroom**: report effective payload savings (tool schema/history bytes broken
  out, byte-savings % reflects actual outbound reduction)
- **Ollama**: Cloud quota tracker (session + weekly) + proactive background OAuth
  token refresh scheduler for all providers

## Fixes
- **Providers**: remove Qwen (OAuth flow stopped working reliably)
- **Passthrough**: detect codex-tui/Codex Desktop as native Codex client — they
  were falling through to the translator and losing fields like `reasoning.summary`
- **OAuth**: scope antigravity header fixes to loadCodeAssist/onboardUser only
- **OAuth**: keep `open` external in the build so xAI/Grok token refresh works on
  Windows
- **OAuth**: declare missing `searchParams` in register-session handler (was a
  500 instead of JSON on error)
- **DB**: `ENABLE_REQUEST_LOGS` env var now overrides the UI setting correctly;
  observability defaults to off (opt-in)
- **Translator**: preserve Codex Responses Lite tool use across chat-native
  OpenAI-compatible providers
- **Translator**: don't drop image-only user messages in `prepareClaudeRequest`
- **Translator**: drop JSON Schema keywords Gemini rejects (`uniqueItems`,
  `contains`, `multipleOf`, `unevaluatedProperties`, `unevaluatedItems`,
  `contentSchema`)
- **Claude**: remove global header cache that leaked one client's identity
  headers onto another client/account sharing the server; gate `anthropic-beta`
  by model instead
- **Antigravity**: drop retired Gemini 3.0 quota tiers, show Gemini 3.6 Flash
  usage bars
- **Cloudflare AI**: declare API key authentication (dashboard showed "No
  connections" despite an active key)
- **GitHub Copilot**: hold monthly-exhausted accounts until UTC month reset
  instead of only cooling down 120s
- **CodeBuddy**: dodge Tencent CN content filter, add usage tracking, normalize
  codebuddy-intl messages
- **Usage**: stop losing cached prompt tokens in the forced-SSE→JSON path
- **Grok CLI**: display the public subscription tier from the OAuth token claim
- **Providers**: count apikey connections for Ollama free-tier card; free-tier/
  apikey providers without `authModes` now default to apikey (were treated
  oauth-only)
- **Build**: include static/public assets in standalone output (login page hung
  on 404s when run via PM2)
- **Server**: support IntelliJ IDEA OpenAI-compatible clients over HTTP (h2c
  upgrade handling)
- **Auth**: redirect already-logged-in sessions away from `/login`
- **CLI tools**: enable Apply button for dynamic OpenAI/Anthropic-compatible
  provider connections
- **CLI**: include complete API artifacts in the CLI package
- **TTS**: a bare self-hosted model name is the MODEL, not the voice — `kokoro`
  was parsed as a voice against a default model, 404ing or synthesising with the
  wrong one
- **Embeddings**: self-hosted embeddings no longer fall back to `api.openai.com`
  when a connection has no `baseUrl` — that silently sent the input text and API
  key to OpenAI under a provider named "Self-hosted"
- **Embeddings**: an adapter that rejects a misconfigured connection now returns
  400 with the reason instead of escaping the handler uncaught
- **Embeddings**: bound the upstream fetch with `FETCH_CONNECT_TIMEOUT_MS` — an
  endpoint that drops packets never returns headers, so the request previously
  hung indefinitely

## Docs
- **i18n**: fix port typo, add RTK Token Saver feature descriptions

# v0.5.45 (2026-07-30)

## Features
- **TTS**: add Xiaomi MiMo text-to-speech (preset voices 冰糖/茉莉/苏打/白桦/Mia/Chloe/Milo/Dean, style control, language hint dropdown with Auto-detect, i18n for Style label/placeholder)
- **Providers**: add Poolside (OpenAI-compatible)
- **Providers**: add api-airforce, baidu, bazaarlink, bluesminds, kilo-gateway, llm7, morph, sambanova, tencent
- **OAuth**: zed / trae / windsurf providers + harden callback proxies
- **CLI tools**: set Claude Code max context tokens
- **Qoder**: PAT auth + refresh model list
- **Gemini**: Gemini 3.6 Flash tier routing + Gemini 3.5 Flash Lite
- **Claude**: bump default Opus to `claude-opus-5`
- **Kiro**: add Claude Opus 5 models
- **Usage**: Kimi and DeepSeek usage handlers
- **Usage**: SuperGrok weekly pool via gRPC-web

## Fixes
- **Refresh**: rotate `refresh_token` between retry attempts
- **Kiro**: canonicalize tool history and route API keys correctly
- **Kiro**: normalize dashboard thinking intensity models
- **Cursor**: stop leaking agent tool errors as text
- **Gemini**: fill empty tool schemas after `$ref` strip
- **Antigravity**: strip `stream_options` from non-stream requests
- **Jina-reader**: recover after transient errors, use JSON POST API
- **Usage**: record exact embedding tokens
- **Tunnel**: preserve successor cloudflared PID
- **Console-log**: initialize capture at server boot + prevent SSE proxy buffering
- **Dashboard**: count dual-auth, free-tier OAuth and API-key connections correctly
- **Dashboard**: flex quota rows, thin global scrollbars, no hidden-row overflow

## Docs
- **i18n**: expand pt-BR translation to 986 terms
- README: Indonesian translation

# v0.5.40 (2026-07-20)

## Features
- **i18n**: add Khmer (km) translations
- **CLI tools**: configure Grok Build subagent models
- **Kimi**: merge OAuth into dual-auth provider, add K3 / K2.7 models
- **Dashboard**: ProviderTopology flow animation

## Fixes
- **DB**: resolve better-sqlite3 parameter binding crash
- **Translator**: pass `service_tier` through OpenAI → Responses conversion
- **Kiro**: map GPT-5.6 reasoning effort fields
- **Kiro**: validate terminal streams before emitting output
- **Kiro**: map GPT reasoning effort fields
- **Codex**: current `client_version` + refresh-aware model sync
- **Alicode-intl**: split into Coding Plan + Model Studio providers
- **Cursor**: HTTP/2 AgentService support + version bump 3.12.17
- **Dashboard**: cut duplicate API/icon spam, lazy-load provider assets


# v0.5.35 (2026-07-16)

## Features
- **xAI**: Grok Imagine video generation (`/v1/videos`) + CLI
- **CLI tools**: Grok Build setup — choose separate main/general-purpose/explore/plan models and preserve each model's context window
- **GitHub Copilot**: route Claude models through Copilot's native `/v1/messages`
- **Kiro**: add GPT-5.6 model family (#2596)
- **RTK**: `X-9Router-Token-Saver` header to bypass token savers per request
- **Providers**: quota visibility settings
- **Translator**: drop temperature for all Claude models
- **i18n**: Thai (th) + Persian (fa) translations / README

## Fixes
- **Providers**: bulk-add API keys no longer overwrite existing keys (gap-fill `Key N`)
- **Anthropic**: lowercase `anthropic-version` header to prevent duplication on `/v1/messages`
- **Alicode-intl**: use DashScope compatible-mode endpoint so standard keys work
- **Grok CLI**: align Grok Build with current subscription protocol (#2590)
- **Grok CLI**: surface `expiresAt` so proactive token refresh fires (#2546)
- **Kiro**: improve direct session cache reuse
- **Models**: populate capabilities for live-catalog LLM models
- **Models**: list compatible provider models in `/v1/models`
- **Thinking**: send explicit `thinking:{type:adaptive}` alongside `output_config.effort`
- **Translator**: strip `client_metadata` when converting openai-responses → openai

## Improvements
- **Perf**: skip inactive background services on startup

## Docs
- README: Persian YouTube tutorial

# v0.5.30 (2026-07-10)

## Features
- **Perplexity**: add Agent API provider (#2492)
- **Grok CLI**: add Grok CLI / Grok Build provider with OAuth device-code flow (#2502)
- **Featherless**: add OpenAI-compatible provider presets
- **SearXNG**: configure endpoint via SEARXNG_URL env (#2499)
- **Providers**: add max thinking level for gpt-5.6-sol (#2500)
- **Headroom**: add extras detection and install UI (#2403)
- **Headroom**: activate/uninstall extras + fix interpreter detection
- **PXPipe**: PXPIPE token saver — multimodal prompt compression (#2465)
- **Proxy-Pools**: auto-rotate strategy for no-auth providers (#2409)

## Fixes
- **Cloudflare-AI**: support accountId in bulk key import (#2449)
- **DB**: backup on schema change, MCP child cleanup, codex models, usage providers OOM
- **Codex**: avoid bare-email OAuth dedup (#2477)
- **CLI**: allow staged app bundle builds (#2479)
- **Headroom**: compress Kiro conversation state (#2488)
- **Gemini-CLI**: raise output floor for thinking and add validated toolConfig (#2486)
- **GitHub**: label Copilot profiles by account identity (#2498)
- **OpenAI-to-Claude**: unwrap bare {function:{…}} tools without parent type (#2473)
- **Translator**: clamp thinking effort max->xhigh for OpenAI format (#2466)
- **RTK/find**: detect and group Windows backslash-style find output (#2448)
- **Codex**: handle fast tier and capacity SSE (#2452)
- **Volcengine-ark**: clamp Kimi max_tokens to 32768 endpoint cap
- **Antigravity**: align provider fingerprint with IDE Desktop 2.1.1 (#2389)
- **Pricing**: update Claude/Codex model rates and add new models

## Improvements
- **i18n(zh-CN)**: complete Chinese translations for all UI strings (#2436)
- **API**: caching for tunnel and version status endpoints
- **Perf**: faster dev startup and lighter bundle

# v0.5.20 (2026-07-07)

## Features
- **Thinking**: per-model thinking level picker on provider page — appends `(level)` suffix to copied model names for forced reasoning effort across all formats (openai, claude, gemini, deepseek, kimi, qwen, zai, minimax, hunyuan, step)
- **RTK**: add JS-native git-log filter (#2423)
- **Caveman**: add targeted upstream-aligned style rules (#2424)
- **i18n**: add Farsi (fa) language support (#2385)

## Fixes
- **Thinking**: strip `(level)` suffix from upstream `body.model` so providers no longer reject requests
- **Translator**: preserve developer instructions in openai-responses conversion (#2434)
- **count_tokens**: count structured Anthropic blocks (#2419)
- **Volcengine-ark**: clamp GLM-5 max_tokens to model output ceiling (#2428)
- **Kimi**: normalize reasoning_effort to backend enum (#2427)
- **Claude**: reconcile max_tokens vs thinking budget and lift per-model ceiling (#2381)
- **Kiro**: deliver system prompt natively, add Opus 4.5/4.7/4.8, tolerate dash version ids (#2366)
- **Headroom**: proxy dashboard through app (#2372)
- **MITM**: recover from stale lock file on server start

# v0.5.18 (2026-07-03)

## Features
- **Usage**: track cached tokens + correct input/output/cache cost (#2209) — hodtien
- **Codex**: show reset credit expiry details (#2290) — Rafli Ahmad Zulfikar
- **NVIDIA**: add new models and capabilities — decolua
- **ClinePass**: add provider support — sternelee

## Fixes
- **Usage**: dedupe streaming request-details log entries — Qin Li
- **Claude**: drop foreign thinking signatures in passthrough — decolua
- Prevent non-SSE stream pipe crash and cross-IdP account overwrites (#2244) — KunN-21
- **Kiro**: route IdC auth to regional CodeWhisperer surface (#2297) — Volodymyr Saakian
- **Kiro**: add Claude Sonnet 5 model support (#2264) — Edison42
- **Xiaomi-tokenplan**: region selector, key validation, multi-connection (#2251) — MiQieR
- **Translator**: strict Anthropic content block compliance (#2225) — Sahrul Ramadhan Hardiansyah
- **Kimchi**: strip reasoning_content echo to bound multi-turn input tokens — KunN-21
- **Kimchi**: bump User-Agent to kimchi/0.1.40 (#2256) — Ansh7473
- **Codebuddy-cn**: strip empty tool_calls arrays to preserve reasoning — zmf
- **Antigravity**: preserve Claude tool delta index (#2223) — Sutarto Jordan Chrisfivo
- **MITM**: generate root CA on server startup (#2228) — Sutarto Jordan Chrisfivo

# v0.5.15 (2026-06-29)

## Features
- Add Kimchi OAuth provider — Nant361
- Refine Qwen vision/video + thinking model patterns — decolua
- Opt-in Codex auto-ping quota keep-alive — Emirhan

## Fixes
- **Responses**: handle response.done terminal events (#2142) — rifuki
- **Headroom**: skip unsafe responses tool history (#2132) — Sutarto Jordan Chrisfivo
- **Translator**: map mid-conversation system message to user (claude→openai) — decolua
- **Gemini**: normalize contents to prevent 400 invalid_argument (#2192) — warelik
- **Gemini**: backfill thoughtSignature + suppress stream done sentinel — WARELIK
- **Alicode**: preserve cache_control for DashScope providers (#2069) — Rex
- **Antigravity**: strip deprecated/readOnly/writeOnly from tool schemas — iletai, Yudhistira-Official
- **CodeBuddy CN**: show bonus packs as one-time, not monthly-replenishing — whale9820
- **Kiro**: strip leaked <thinking> tags from content stream (#2158) — hamsa0x7
- **Tray**: make Windows context menu DPI-aware — Emirhan
- **Kilocode**: expose full gateway catalog in combo model picker — jellylarper
- **OpenCode**: fix Go GLM — decolua

# v0.5.12 (2026-06-26)

## Features
- Add token-saver dashboard page — decolua
- Add bulk delete for provider connections — teddytkz
- Resolve GitHub Copilot model catalog from upstream — caiqinzhou
- Add Venice AI provider — Brokenc0de
- Add Kiro external_idp import for Microsoft SSO (CLIProxyAPI) — Stevanus Pangau
- Overhaul Blackbox provider catalog + WebUI test support — suryacagur

## Fixes
- Provider thinking compatibility (DeepSeek/Gemini) — Mink Nguyen
- Stop double-counting streaming usage at source — decolua
- Usage logging dedupe to reduce stats churn — Mink Nguyen
- Prevent non-JSON SSE lines / duplicate [DONE] from breaking clients (PR #2046) — qianze
- Resolve Gemini TTS models from catalog — nguyenha935
- Support Kiro IDC (organization) token import — quanturbo
- Preserve forced streaming for JSON clients (#2031) — Joseph Yaksich
- Preserve Responses text format (Codex) — tenglong
- Support Gemini native TTS generateContent endpoint — nguyenha935
- Add missing zh-CN endpoint key label (i18n) — weimaozhen
- CodeBuddy: only send reasoning params when client requests reasoning (#2071) — Rex
- CodeBuddy CN: show one-shot bonus packs as expiring, not monthly-replenishing
- Show custom provider models in combo picker — Sapto
- Docker: add docker-compose.yml with headroom enabled by default — nitsuahlabs
- Clarify token diagnostics vs provider billing (headroom, #1998) — Sutarto Jordan Chrisfivo
- Translate openai-responses input through OpenAI for compression (#1998) — Ankit
- Kiro: report 1M context window for claude-opus-4.8 — EdisonPVE
- Avoid stale redirects after auth changes (#2100) — Emirhan
- Mark Claude Opus 4.7 (dashed id) as 1M context — Brokenc0de
- Preserve reasoning effort through Codex translations — ntdung6868
- Token-saver: full width card layout — decolua
- Antigravity: retry transient upstream failures — Sutarto Jordan Chrisfivo
- Param-support: handle strip rules without match/drop (#1960) — Joseph Yaksich
- Translator: resolve custom provider prefix in debug endpoint (#1083) — hamsa0x7

# v0.5.8 (2026-06-21)

## Features
- **Antigravity**: native image generation support (image models tagged kind:image, shown in the media-providers UI)
- **CodeBuddy CN**: API key auth + credit quota tracker
- **CodeBuddy CN**: short model prefix alias "cbcn"

## Fixes
- **MiniMax-M3**: enable vision capability
- **Headroom**: support Docker sidecar proxy
- **Antigravity**: image executor fixes
- **mimo-free**: Chrome User-Agent rotation to bypass anti-abuse gate
- **cloudflare-ai**: flatten content-part arrays to string to avoid oneOf 400 (#1926)
- **Translator**: normalize tools to Anthropic-native shape for non-Anthropic providers
- **CLI**: handle Next.js 16 nested standalone output path (#1940)
- **Codex**: preserve custom tools during request normalization
- **next.config**: add new route for responses endpoint to API

# v0.5.6 (2026-06-20)

## Features
- **Ponytail**: minimalist code generation feature
- **Headroom**: proxy lifecycle management + dashboard UI (one-click start/stop, install detection, status probing, token saver, claude↔openai shape conversion)
- **CodeBuddy CN**: new OAuth provider (copilot.tencent.com) — 15-model catalog, /v2 inference, forced streaming, OpenAI-style reasoning
- **OpenCode-Go**: align models with official endpoints; route Qwen 3.7 MiniMax via /v1/messages, GLM/Kimi/DeepSeek/MiMo via /chat/completions

## Fixes
- **Anthropic-compatible validation**: use POST /v1/messages (GET /models not spec, false "invalid" for valid keys)
- **CLI tools**: tolerate JSONC configs in all 8 settings routes (opencode, openclaw, kilo, droid, cowork, copilot, claude, cline)
- **Gemini/Antigravity**: preserve 'pattern' in tool schema translation (glob/grep)
- **Combo/Fusion**: flatten Anthropic-style tool messages in panel calls (prevent 503)
- **Models**: store provider custom models by provider scope
- **Perplexity**: use /v1/models endpoint for key validation

# v0.5.4 (2026-06-18)

## Fixes
- **Kiro**: honor thinking effort budgets
- **AG/Kiro/Xiaomi**: provider fixes
- **Combo/Fusion**: flatten tool history in panel calls to prevent 503
- **LLM selector**: show custom vision models in selector and model list
- **Image**: prevent compatible nodes from shadowing provider aliases

# v0.5.2 (2026-06-17)

## Features
- **Combo Fusion strategy** — fans the prompt out to all member models in parallel, then a configurable judge model synthesizes one final answer (quorum-grace, anonymized sources, graceful degradation)
- **Per-combo strategy selector** — pick `fallback` / `round-robin` / `fusion` / `capacity` per combo (replaces the old round-robin toggle), with a judge picker for fusion
- **Capacity auto-switch** — reorders models per request so images/PDFs route to capable models first
- **Kiro headless API-key auth** (`ksk_`) + direct `claude↔kiro` route that avoids the lossy OpenAI two-hop pivot
- **Claude auto-ping** — warms the 5h quota window right after reset so a fresh window starts immediately (per-connection toggle)

## Fixes
- **Claude 429**: stop hammering the OAuth usage endpoint — cache resetAt, throttle quota refresh to 3 min, cool down after a 429 (chat unaffected)
- **Usage logs always empty**: missing `await` on `getAdapter()` in `getRecentLogs` made `/api/usage/logs` & `/api/usage/request-logs` return nothing
- **Executors**: strip params unsupported by the provider/model (drops deprecated `temperature` for claude-opus-4 → Anthropic 400)
- **Translator**: derive deterministic tool_call ids for gemini/antigravity → OpenAI so function call/response pair correctly (fixes tool-pairing 400s)
- **Antigravity**: strip `optional` from tool schemas before sending to Gemini
- **Claude-to-OpenAI**: handle OpenAI-format responses in the non-streaming path (e.g. xiaomi-tokenplan)
- **Usage views**: show edited connection names consistently across Providers & Quota Tracker
- **Security**: hardened reverse-proxy local-access trust
- **Security**: SSRF hardening on web fetch

## Internal
- Large **open-sse / translator refactor** (~40 commits): unified provider/model registry (LiteLLM-style `models[]` + `kind` field, 100 co-located registry files), single-sourced media/OAuth/refresh/token URLs, registry-based dispatch for usage & token-refresh, DRY translator concerns (buildUsage, encodeDataUri, finishReasonMap, chunkBuilder, reasoningDelta…), ESM-safe registry init, large-file splits, dead-code removal, and golden/no-regression test gates

# v0.4.80 (2026-06-13)

## Features
- Vercel AI Gateway: support embeddings, images and credit usage (#1183)
- Add MiMo Free no-auth provider (#1789)
- Vertex: support ADC `authorized_user` credential
- Cowork: re-enable Claude Cowork with preset-only stdio MCP
- Codex: bulk add accounts via JSON (#1719)
- Kiro: enable multi-endpoint failover for GenerateAssistantResponse (#1722)

## Fixes
- Security: re-auth on DB export/import + SSRF guard on web fetch
- Auth: real client IP rate-limiting + remote default-password guard
- Cerebras/Mistral: strip unsupported `client_metadata` from downstream requests (#1742)
- SiliconFlow: update baseUrl `.cn` -> `.com` + curate verified model list (#1760)
- Gemini-to-OpenAI: route unsigned thought parts to `reasoning_content` (#1752)
- Claude-to-OpenAI: strip Anthropic billing header from system prompt (#1765)
- Anthropic-compatible: send Bearer auth for third-party gateways (#1795)
- Usage-stats: avoid partial stats on initial SSE race (#1767)
- Proxy: use `export default` in proxy.js for Next.js 16 middleware detection
- Claude passthrough: add body normalization
- GitHub Copilot: refresh missing/expired token on models discovery (#1727) + add mappable gpt-5-mini/gpt-5.4-nano slots for Copilot MITM (#1653)
- Kiro: auto-resolve profileArn to prevent 403 on IDC login, enhance profile ARN resolution, update endpoint to `runtime.us-east-1.kiro.dev` (#1713)
- Tunnel: detect system-installed Tailscale via dual-socket probe (#1723) + non-blocking probes to prevent UI freeze
- CommandCode: force `stream=true` in transformRequest (#1706)
- Qoder: increase timeouts for reasoning models and improve stream handling
- Dashboard: show provider node name instead of connection name in topology (#1770) + show explicit `kind="llm"` combos on combos page (#1684)

## Docs
- README: add Indonesian 9Router tutorial video (#1709)

# v0.4.71 (2026-06-06)

## Features
- Caveman: add wenyan classical Chinese levels and sync upstream prompts; locale-based visibility on endpoint page
- i18n: endpoint exposure notice across multiple languages + Russian README
- Antigravity: add gemini-3.5-flash-extra-low (Low) model
- xiaomi-tokenplan: add Claude-native MiMo V2.5 Pro alias via dedicated executor
- Qoder: fetch latest model + dashboard import-model button (#1642)
- MiniMax: add MiniMax-M3 + update Quota Tracker coding/CN (#1631)

## Fixes
- Codex: harden streaming timeouts (stall/connect raised to 60s, configurable per-provider), accept `response.done` event, and always emit a terminal `response.failed` + `[DONE]` for Responses passthrough when a stream closes, stalls, or aborts before a terminal event — prevents codex clients from hanging (#1648, #1680, #1688, #1618)
- Codex: durable OAuth refresh lifecycle (#1664)
- Tunnel: skip virtual interfaces to prevent false netchange watchdog
- Claude: fix forced tool_choice 400 on cc/ OAuth route (#1592)
- Proxy: raise Next client body limit to 128MB via `NINEROUTER_PROXY_CLIENT_MAX_BODY_SIZE` (#1529, #1572)
- MiniMax: echo `reasoning_content` on follow-up turns to avoid 400 (#1543)
- Kiro: handle 400 on tool-bearing history without client tools; add mappable "auto" model slot; fix binary EventStream crash + add models & TTS tool filtering
- Antigravity: passthrough tab-autocomplete + mark default agent slot mandatory
- Qoder: allow `qmodel_latest` model key (#1638)
- Providers: restore one-connection guard for compatible/embedding nodes
- Model-test: route image/STT probes to their real endpoints, harden STT ping; add opencode-go + xiaomi-tokenplan to connection test (#1576, #1628)

## Improvements
- Dashboard: reorganize menu actions across sidebar/header/profile
- Translator: add data-driven coverage, bug-exposing cases, and real provider smoke tests

# v0.4.66 (2026-05-29)

## Features
- Add Qoder provider: device-flow OAuth, COSY signing, WAF-bypass body encoding, live model catalog, dashboard quota tracker, 11 models (#1372)
- Add new models: Claude Opus 4.8 (Claude Code), GPT 5.4 Mini (Codex)

## Fixes
- DeepSeek thinking mode: echo `reasoning_content` back on follow-up/tool-call turns so OpenCode-free and custom providers no longer 400 with "reasoning_content must be passed back" (#1543)
- Reasoning injector: match deepseek/kimi model ids case-insensitively (covers custom providers using capitalized model names)
- OpenCode suggested-models: include free models without the `-free` suffix, e.g. `big-pickle` (#1535)

## Improvements
- Codex: trim sunset models, keep gpt-5.5 / gpt-5.4 / gpt-5.3-codex family, add gpt-5.4-mini
- volcengine-ark: refresh model list (add DeepSeek-V4-Flash/Pro, drop EOL entries)
- Lower stream stall timeout 35s → 30s for faster hang detection

# v0.4.63 (2026-05-26)

## Fixes
- GitHub Copilot: never route Gemini/Claude models to the `/responses` endpoint; prevents misleading "does not support Responses API" 400s (#1062)
- proxyFetch: restore missing `Readable` import causing runtime `ReferenceError` in DNS-bypass fetch path

## Improvements
- Lower stream stall timeout from 60s → 35s for faster hang detection

# v0.4.62 (2026-05-26)

## Fixes
- Codex: auto-retry when upstream drops mid-stream (no more hangs)
- Codex: fix random 400/404 errors, tool-calling failures, and unstable prompt cache
- MITM: support Antigravity 2.x 
- Sanitize Read tool args to prevent retry loops from non-Anthropic models (#1144)
- Implement json_schema fallback for OpenAI-compatible providers without native Structured Output (#1343)
- Strip empty Read pages argument in OpenAI-to-Claude translator (#1354)
- Forward Gemini output dimensions for embeddings (#1366)
- Resolve setState-in-effect errors in dashboard components (#1362)
- Gemini CLI: reuse stored OAuth project IDs for quota checks and show clearer setup guidance when the project is missing (#1271, #1428)

## Features
- Add Cloudflare Workers proxy deployer and pool integration (#1360)
- Add Deno Deploy relays support and improved proxy pools dashboard layout (#1437)

## Improvements
- Refactor Tunnel into dedicated Cloudflare and Tailscale manager modules
- Refactor tokenRefresh service with in-flight dedup to prevent refresh_token_reused errors

# v0.4.59 (2026-05-21)

## Fixes
- OAuth: fix login flow on Windows

# v0.4.58 (2026-05-21)

## Features
- xAI Grok provider (OAuth, API key, image)
- Provider limits: paginated accounts with page size controls

## Fixes
- Tailscale: fix connection status on Windows (#1300)
- Tunnel: fix false "checking" when tunnel URL is reachable
- Stream: fix pipe errors on client disconnect/abort

# v0.4.55 (2026-05-18)

## Features
- Xiaomi MiMo Token Plan: region selector (Singapore / China / Europe) — keys are cluster-specific
- Antigravity: risk confirmation dialog before first connection
- Gemini CLI: surface upstream retry delay on 429 errors

## Fixes
- MITM: cannot kill process on macOS under sudo (lsof not found in PATH)
- Stream: false-positive stall timeout on Claude reasoning / Kiro responses
- Tunnel: cannot re-enable after disable (stuck state)
- Tunnel: cloudflared error messages now include log tail for easier debugging
- Language switcher: applies selected locale immediately on close (#1234)
- Antigravity OAuth: metadata now matches the official client

## Improvements
- Gemini CLI: bump engine to 0.34.0
- Re-hide `qwen` (OAuth EOL) and `iflow` (not ready) providers

# v0.4.52 (2026-05-17)

## Features
- Add Vercel AI Gateway provider support (#1183)
- rtk: Kiro format tool result compression — handle conversationState.history & currentMessage, preserve error results, ~13.6% savings (#1194)

## Fixes
- openclaw: normalize agent.model object form `{primary, fallbacks}` before .startsWith → fix TypeError & 'not configured' status (#1216)
- Usage Details pagination: stay inside mobile viewport <640px (#1218)
- Fix test model error
- Fix MIMO provider in Codex
- Disable log file creation when using MITM AG

# v0.4.50 (2026-05-16)

## Fixes
- Fix duplicate tray icon on macOS when hiding to tray
- Fix tray not showing in background mode on macOS
- Fix hide to tray broken on Windows/Linux
- Fix Shutdown button in web UI not working

# v0.4.49 (2026-05-16)

## Features
- Add Kiro provider support: full request/response translation, live model listing, reasoning content support
- Add `buildOutput` RTK filter with autodetect for npm/yarn/cargo build logs
- Add MITM warning notification in tray and dashboard

## Improvements
- Add modalities (input/output) to model configuration for OpenCode
- Fix tray hide-to-tray: keep current process alive instead of spawning detached child (fixes macOS NSStatusItem ghost icon)
- Fix tray kill: graceful shutdown with SIGTERM/SIGKILL escalation
- Fix SIGHUP handling so macOS terminal close doesn't kill tray process
- Hide deprecated providers (qwen, iflow, antigravity)
- Update i18n across 32 languages

## Fixes
- Fix model check (test-models) blocked by dashboardGuard: pass machineId-based CLI token in internal self-calls

# v0.4.46 (2026-05-15)

## Breaking Changes
- Tunnel public URL changed — old tunnel links no longer work, please reconnect to get the new URL
