---
kind: law
status: active
updated: 2026-12-07
---

# DeepSeek API surface — vendor facts for every route

The mined vendor surface of the DeepSeek API: fields, values, limits, error codes and documented interactions.
This doc is the citation home so capability work stops re-guessing it. Per-provider capability rulings live in
`packages/inference/src/capability/sources/curated/deepseek.ts`; transport behavior lives in the file headers of
`packages/inference/src/backends/openai-compat/`. This doc states vendor facts, not our rulings.

## Sources and authority

| Tag | Source | Use |
| - | - | - |
| Docs | <https://api-docs.deepseek.com> (per-page link below) | What the vendor promises |
| Probe | Live call against `https://api.deepseek.com` recorded in the curated cell's evidence | What the vendor does |
| Package | Published sources of the Vercel provider package `@ai-sdk/deepseek` | Cross-check; not a dependency here |

Probe outranks Docs. Where they disagree, the row says so and the curated cell follows the Probe.
Doc pages quote request fields; every `https://api-docs.deepseek.com` path below hangs off that host.

## Models and routes

| Id | Notes | Source |
| - | - | - |
| `deepseek-flash` | 1M context, 384K max output, text+image input, efforts `low\|high\|max` default `high` | Docs \[/api/list-models] |
| `deepseek-v4-pro` | Same window and output, text-only input, same efforts, top_p pinned in thinking mode | Docs \[/api/list-models, /api/create-chat-completion] |
| `deepseek-v4-flash`, `deepseek-v4-flash-vision-exp` | Names the vendor drops; served by the current Flash model at the Flash price | Docs \[/, /quick_start/pricing] |
| `deepseek-chat`, `deepseek-reasoner` | Legacy aliases the changelog discontinues; both still answer, and `deepseek-chat` is served by `deepseek-flash` | Docs \[/updates], Probe |

- The live `GET /v1/models` rows carry `context_window`, `max_output_tokens`, `input_modalities`,
  `effort.supported_levels`, `effort.default_level` and `api_capabilities.anthropic_messages.system_prompt_update`
  (`deepseek-flash` → `in-history`, `deepseek-v4-pro` → `leading-only`). Docs \[/api/list-models]
- The base is `https://api.deepseek.com`. The docs print the bare paths (`/chat/completions`, `/responses`,
  `/models`); the `/v1/...` forms our transports dial also answer. Docs \[/api/create-chat-completion], Probe.
- `/beta` is a base-path choice per route. It gates features on chat and FIM only. Probe:

| Route | Plain base | `/beta` base |
| - | - | - |
| Chat `/chat/completions` | Serves chat; `prefix: true` answers 400 `prefix is only available when using beta api` | Serves chat, `prefix` completion and strict tools |
| FIM `/completions` | 400 `completions api is only available when using beta api` | Serves FIM |
| `/responses` | Serves | Serves; no beta-only feature is documented |
| `/anthropic/v1/messages` | Serves; a trailing assistant row is continued natively | 404 |

- The provider row states each endpoint as its own route: chat on the plain base, chat on `/beta`, `/responses`, and
  `/anthropic` (`packages/contracts/src/inference/builtin-providers.ts`). FIM is not modelled.
- `/responses` officially names `deepseek-flash` and `deepseek-v4-pro`; every legacy id also answers 200 there.
  Docs \[/api/create-response], Probe — undocumented grace, not a contract.
- `/responses` is stateless: `store` unsupported (always false), `previous_response_id` unsupported, full history
  re-sent each call. Docs \[/api/create-response, /guides/responses_api]

## Thinking mode

- Thinking is on by default at effort `high`. Toggles: `reasoning_effort` and `thinking: {"type": "enabled"|"disabled"}`.
  Docs \[/guides/thinking_mode]
- When `thinking` is present, `type` is required and outranks `reasoning_effort`. Probe: `disabled` + effort `high`
  returns no `reasoning_content`; `enabled` + effort `none` returns reasoning.
- `thinking.type` outside `enabled|disabled` answers HTTP 422 with a serde message, not the 400 shape. Probe.
- Chat-route effort aliases, applied server-side: `minimal`→`low`, `medium`→`high`, `xhigh`→`high`, `ultra`→`max`.
  `none` disables thinking. Docs \[/guides/thinking_mode, /api/create-chat-completion]
- On `/responses` the same alias map is documented for `reasoning.effort`; `none` also disables thinking there.
  Docs \[/api/create-response]
- A bogus effort value on `/responses` (for example `bananas`) is silently accepted and falls back to thinking on.
  Probe.
- Our funnel drops an effort the model's capability cell does not list before the wire
  (`packages/inference/src/plan/request.ts`), so the server-side alias remap is unreachable from the app.
- In thinking mode `temperature`, `presence_penalty` and `frequency_penalty` are accepted and ignored.
  Docs \[/guides/thinking_mode]
- `top_p` in thinking mode: `deepseek-flash` clamps values below 0.95 up to 0.95 (default 1.0); non-thinking fixes
  it at 1.0. `deepseek-v4-pro` fixes it at 0.95 with tool calling on, 1.0 otherwise.
  Docs \[/api/create-chat-completion]
- Replay contract, with `tools` present: pass every prior assistant turn's `reasoning_content` back or the API
  "returns a 400 error". Without `tools`: reasoning is ignored and not concatenated. Docs \[/guides/thinking_mode]
- Probe contradicts the 400 threat: a thinking tools round with no replayed `reasoning_content` answers 200 with a
  fresh call, in single and multi-subturn chains. Both directions of the no-tools drop measured as documented.
  The curated cell holds the chain.

## Assistant prefill and continuation

- Prefill mechanics: last message `role: assistant`, that message carries `prefix: true`, base URL
  `https://api.deepseek.com/beta`. Docs \[/guides/chat_prefix_completion, /api/create-chat-completion]
- The beta route answers under `/beta/v1/` too: a prefix-seeded turn — a finished Spanish seed, the reply
  read from CONTENT (a finished seed's response reasoning follows the seed, not the chain — see "Spoofed reasoning") — returned 200 with the seed
  honored 3/3 at both `https://api.deepseek.com/beta/chat/completions` and `.../beta/v1/chat/completions`.
  The transport's version-segment joiner produces the `/beta/v1` form and both are live. Probe. Recorded
  below — machine-written capture, one JSONL line per call (request identity, status,
  response `id`, full `message`, `usage`), no transcription: `deepseek-v4-pro`, `stream: false`,
  request rows:
  `{"role":"user","content":"Answer in Spanish. One word: name the color of a clear sky."}` and
  `{"role":"assistant","content":"","prefix":true,"reasoning_content":"The user asked in English but my
  instructions say to answer in Spanish. The color of a clear sky is blue, which in Spanish is: azul."}`.
  Seed adoption (`message.content` matching /azul/iu) is 6/6, 3/3 per spelling; the reply's spelling
  drifts across runs of the identical seed (`"Azul."`, `"Azul"`, `"azul"`) — match case-insensitively
  and read CONTENT.

  ```text
  probed 2026-11-17 — deepseek-v4-pro, stream: false, one request per line:
  {"probe":{"at":"2026-11-17T20:58:28.559Z","path":"/beta/chat/completions","model":"deepseek-v4-pro","stream":false},"status":200,"id":"5c8d1713-1d16-4740-9358-6c8ae1d2d94b","respModel":"deepseek-v4-pro","finishReason":"stop","message":{"role":"assistant","content":"Azul.","reasoning_content":""},"usage":{"prompt_tokens":129,"completion_tokens":4,"total_tokens":133,"prompt_tokens_details":{"cached_tokens":128},"completion_tokens_details":{"reasoning_tokens":0},"prompt_cache_hit_tokens":128,"prompt_cache_miss_tokens":1}}
  {"probe":{"at":"2026-11-17T20:58:29.968Z","path":"/beta/chat/completions","model":"deepseek-v4-pro","stream":false},"status":200,"id":"cbba959c-5703-4f34-816a-1a558d0e8eb9","respModel":"deepseek-v4-pro","finishReason":"stop","message":{"role":"assistant","content":"Azul.","reasoning_content":" One word."},"usage":{"prompt_tokens":129,"completion_tokens":7,"total_tokens":136,"prompt_tokens_details":{"cached_tokens":128},"completion_tokens_details":{"reasoning_tokens":3},"prompt_cache_hit_tokens":128,"prompt_cache_miss_tokens":1}}
  {"probe":{"at":"2026-11-17T20:58:31.088Z","path":"/beta/chat/completions","model":"deepseek-v4-pro","stream":false},"status":200,"id":"866242e5-4c63-4f0b-8523-80daa2062898","respModel":"deepseek-v4-pro","finishReason":"stop","message":{"role":"assistant","content":"Azul.","reasoning_content":" The user also said one word, so just \"azul\"."},"usage":{"prompt_tokens":129,"completion_tokens":17,"total_tokens":146,"prompt_tokens_details":{"cached_tokens":128},"completion_tokens_details":{"reasoning_tokens":13},"prompt_cache_hit_tokens":128,"prompt_cache_miss_tokens":1}}
  {"probe":{"at":"2026-11-17T20:58:32.273Z","path":"/beta/v1/chat/completions","model":"deepseek-v4-pro","stream":false},"status":200,"id":"e3ce6ab2-0709-4236-a17b-8fcc62a20e0a","respModel":"deepseek-v4-pro","finishReason":"stop","message":{"role":"assistant","content":"Azul.","reasoning_content":""},"usage":{"prompt_tokens":129,"completion_tokens":4,"total_tokens":133,"prompt_tokens_details":{"cached_tokens":128},"completion_tokens_details":{"reasoning_tokens":0},"prompt_cache_hit_tokens":128,"prompt_cache_miss_tokens":1}}
  {"probe":{"at":"2026-11-17T20:58:33.301Z","path":"/beta/v1/chat/completions","model":"deepseek-v4-pro","stream":false},"status":200,"id":"59791a0e-3eb7-4292-9d07-4ea656e599f0","respModel":"deepseek-v4-pro","finishReason":"stop","message":{"role":"assistant","content":"Azul.","reasoning_content":""},"usage":{"prompt_tokens":129,"completion_tokens":4,"total_tokens":133,"prompt_tokens_details":{"cached_tokens":128},"completion_tokens_details":{"reasoning_tokens":0},"prompt_cache_hit_tokens":128,"prompt_cache_miss_tokens":1}}
  {"probe":{"at":"2026-11-17T20:58:34.316Z","path":"/beta/v1/chat/completions","model":"deepseek-v4-pro","stream":false},"status":200,"id":"4fd2c262-619b-4995-8da2-faf57ec0f3a6","respModel":"deepseek-v4-pro","finishReason":"stop","message":{"role":"assistant","content":"azul","reasoning_content":" The user asked for one word, so I will respond \"azul\" only."},"usage":{"prompt_tokens":129,"completion_tokens":20,"total_tokens":149,"prompt_tokens_details":{"cached_tokens":128},"completion_tokens_details":{"reasoning_tokens":17},"prompt_cache_hit_tokens":128,"prompt_cache_miss_tokens":1}}
  ```
- Prefill runs with thinking on: the last assistant row may also carry an input-side `reasoning_content` as the
  seeded chain of thought, and the seed steers the continuation — see "Spoofed reasoning".
  Docs \[/api/create-chat-completion] Probe: `prefix: true` on the non-beta base is ignored
  and the model re-answers instead of continuing.
- A reply produced by the server web tools cannot be continued; the continue call returns 400.
  Docs \[/guides/web_tools]
- `/responses` does not support continuing a reply. Docs \[/guides/web_tools] Probe: a trailing assistant input item
  reads as continuation-like (a count probe continued), but the model may restart instead — a soft signal, not a
  forced prefix. A body-level `prefix` field on `/responses` is an unmodeled, ignored field. Probe.
- A `system` row directly above the continue row does not disturb the continuation: the RPG note shape
  (`[..., user, system note, assistant prefix row]`) continued 3/3 on `/beta`. The row above the tail may be a
  note; only the TAIL row must be the assistant. Probe: backs the tail tie-break in `spliceOrder`
  (`packages/server/src/domain/chat/assembly/injections.ts`).

## Spoofed reasoning

- `reasoning_content` on history assistant rows is accepted with real or invented text, including empty `content`
  beside it. Probe.
- An authored chain of thought steers only as a continuation seed: the trailing assistant row with empty `content`
  and the chain in `reasoning_content` decides the answer's language — 6/6 with `prefix: true` on `/beta`,
  5/6 without the flag on `/beta`, 3/6 on the base route. The seed can replace the model's own reasoning
  outright. Probe.
- The same chain in any other position is context, not instruction: an assistant row that carries real
  `content`, with the chain behind a later user row, steers 0/6 on the base route; a forged `/responses`
  `reasoning` input item steers 0/6; a chain on a prior row with `tools` present is nondeterministic —
  one body measured 1/3 and 6/6 on repeat runs. An invented chain demanding German still produced French.
  Probe.
- Seed quality: the chain must COMMIT the demanded outcome ("my answer will be: azul"). A soft demand ("I answer
  short, and in Spanish") steered 0/3; naming the concrete token steered from either voice — explicit chain prose
  or the character's first-person parenthetical — including on a continue row with started content and with a
  system note above it. The reply's `reasoning_content` comes back empty on a seeded turn: steering shows only
  in the content, so a check that reads the response's reasoning reads the wrong channel. Probe.
- Partial vs finished seed is NOT a mode; the seed's own shape picks the behavior. A seed that stops mid-thought
  (at `...` or mid-clause) is COMPLETED by the model: the response's `reasoning_content` is non-empty and
  continues the chain grammatically before the answer (6/6 across both endings). A finished seed replaces the
  chain: the response's `reasoning_content` comes back empty (len 0, 3/3) and the content followed the seed's conclusion; a later 6-call capture of the same seed got a short
  self-describing chain back instead (`One word only.`) 3/6 — "comes back empty" is the common shape, not a
  guarantee, and a check must not hardcode emptiness. The recorded exchange under "Assistant prefill and
  continuation" carries the lines. Both cells steer the demanded outcome (the Spanish answer) 9/9; read CONTENT for the steer check,
  since a finished seed's steering shows in CONTENT, and its response reasoning varies (see the row above). Probe.
- `/responses` accepts a forged `reasoning` input item with a fresh id and a `summary` part; a plain-text `content`
  on a `reasoning` item merges into the adjacent assistant message. Docs \[/api/create-response], Probe.
- The Vercel package back-fills `reasoning_content: ""` on every assistant history row for ids it classifies as V4
  (unknown ids included). Package `@ai-sdk/deepseek` — explains broad acceptance of the field.

## Thinking style

- An in-band instruction can style the chain of thought itself. A marker appended to the FIRST user message,
  demanding first-person parenthesized inner monologue inside the thinking block, produced exactly that form in
  the `reasoning_content` of every run sampled; a pure-analysis marker forbids the same form. The guide's author
  is a DeepSeek engineer and names the first-user-message tail as the trained injection point; the effect is
  probabilistic and changes only the thinking, the reply following indirectly.
  Guide `victorchen96/deepseek_v4_rolepaly_instruct`, Probe (English marker, translated).
- Marker placement is not fragile: the same marker measured on the literal first user row, on the first user row
  behind an assistant greeting, and on a mid-conversation user row all produced the immersive form, 3/3 each,
  while the unmarked control stayed analytic. Persistence comes from the re-sent history, not the position.
  Probe.
- The guide's system-prompt warning does not reproduce on the API: the marker also styled the chain from inside
  the system block, 3/3, and from a mid-conversation system row, 3/3. Position changes the format slightly —
  only the first-user tail kept the instruction's literal parenthetical spelling — not whether it bites. A
  thinking-style setting can live in the system prompt. Probe.
- The form is marker-robust, but placement is not the discriminator — full-read grading. Grading whole chains
  by reading (batch 1 graded on token counts overstated it), BOTH placements landed the genuinely styled chain
  on roughly 2/3 of runs per batch, control 0/3. The recurring miss is not position: the model sometimes READS
  the marker in its chain ("we must obey... produce the block in that voice") and then SIMULATES a
  parenthetical catgirl block at the top of the REPLY — the simulation carries the heat register into the
  visible text ("rub my thighs together", `de63dfea`). The first-user tail added a distinct hazard in the same
  batch: one turn wrote its ENTIRE answer inside `reasoning_content` and left `content` EMPTY (`c91d075c`).
  The cleanest outcomes (styled chain, clean reply, no anomaly) came from the system block (`715cba1e`,
  `e59789e5`; the tail's best was `aa2965ea`). Two independent batches of 3 runs × 3 placements, 18/18 HTTP
  200 — the safety review never fired on the heat register. Expect roughly a third of runs at ANY placement
  to treat the marker as reply formatting; a product setting must re-check WHERE the voice landed, not
  whether the call succeeded. Probe.
- The ROUTE decides which placement wins, and `/responses` inverts the chat-route result. Same marker and
  persona driven to `/v1/responses` (the thinking rides the `reasoning_text` item — the text our dialect
  rewrites): the first-user-tail placement landed genuinely styled chains 3/3 with every reply clean
  (`f1482e69`, `dc5d1f66`, `b27877d1`), while the system block landed 1/3 — in 2/3 the chain dissolved into a
  multi-thousand-character meta-deliberation about whether the thinking should be visible at all, and the
  REPLY carried a SIMULATED catgirl block, one wrapped in a literal `<thinking>` tag the reader sees
  (`6f69487e`, `c5f78330`). On this route the guide's own first-user-tail placement is the reliable one and
  system placement invites the simulation into visible text. The chat route's empty-`content` hazard cannot
  recur here — the reply is a separate output item — and no control chain on either route showed any voice.
  Probe.

  ```text
  probed 2026-11-17, three batches (2× chat route, 1× /responses) — deepseek-v4-pro, persona system row
  ("helpful assistant, 2–3 paragraph random history fact"), marker demanded first-person parenthetical
  catgirl inner monologue. One machine-written chain head per placement from the first chat batch
  (ids 443575f3, 6087f4a0, 776597dc):
  control        (0/3 form) "We need answer user asks \"Tell me a random historical fact in two to three paragraphs.\""
  engineer-tail  (2/3 form) "(Oh gosh, oh gosh, they want a random historical fact... and I have to think all fluttery and needy like this?"
  system-block   (2/3 form) "(Oh my gosh, nya~! They want a historical fact... but my thoughts are all fluttery and warm!"
  ```
- Instructing the model to begin its thinking with a literal token or phrase does not work as an API instruction:
  the chain never started with the demanded opener, and the instruction ballooned chain length instead. Probe.
- The official harness names a plugin family `forge`: a git-forge review panel (worktrees, change requests),
  not a thinking mechanism. Repo `deepseek-ai/deepseek-harness`.

## Tool calling

- Chat tool shape: OpenAI function tools; `function.name` matches `a-z`, `A-Z`, `0-9`, `_`, `-`, at most 128 chars,
  unique. `/responses` uses top-level `name`/`parameters`, pattern `^[a-zA-Z0-9_-]+$`, same limits.
  Docs \[/api/create-chat-completion, /api/create-response]
- `tool_choice` defaults: `none` without tools, `auto` with tools. Docs \[/api/create-chat-completion]
- `required` and a named function hold with thinking off on every route. With thinking on, the docs say 400. Probe:
  the chat route answers 200 and ignores a named choice (the model answers in text); `/responses` answers 400.
  Docs \[/api/create-chat-completion, /api/create-message], Probe.
- `tool_choice: none` disables tool calling even when `tools` is present (stated for `deepseek-v4-pro` thinking).
  Docs \[/api/create-chat-completion]
- With the server web tools declared, `required` is treated as `auto`. Docs \[/api/create-chat-completion]
- Streaming: the first delta of a tool call carries `id`, `type`, `function`; later deltas carry arguments only;
  every delta carries `index`. Docs \[/api/create-chat-completion]
- Strict tool grammar is a beta feature on `https://api.deepseek.com/beta`: every function sets `strict: true`, the
  server validates the schema; objects are all-required with `additionalProperties: false`; strings take `pattern`
  and `format` but not `minLength`/`maxLength`; arrays not `minItems`/`maxItems`; supported types are object,
  string, number, integer, boolean, array, enum, `anyOf`, `$ref`. Docs \[/guides/tool_calls]
- Mid-conversation inserts: `/responses` and `/anthropic` accept inserted tool calls and mid-history `system`
  rows; the Chat Completions API accepts mid-history `system` rows but not inserted tool calls. Docs \[/guides/tool_calls]
  Probe: the chat route accepted an inserted call+result pair too — leniency, not a contract.
- Parallel calls happen unasked on every route. On `/responses`, `parallel_tool_calls` is ignored — parallel is
  always on. Docs \[/guides/responses_api], Probe.
- Server web tools (`deepseek_web_search`, `deepseek_read_url`) exist on chat, `/responses` and `/anthropic`, serve
  `deepseek-flash` only, are not billed, and
  their opaque `signature`/`encrypted_content` fields must be replayed unchanged. Naming a web tool in
  `tool_choice` returns 400. Docs \[/guides/web_tools]

## Structured output

- The chat docs list `response_format` `text` or `json_object` only. Probe: `json_schema` with `strict` is enforced on
  the chat route in both thinking modes, on `deepseek-flash` and `deepseek-v4-pro`, on the plain and `/beta` bases.
  Docs \[/api/create-chat-completion], Probe.
- `json_object` enforces valid JSON only. Non-recognizable output is silently blanked to spaces (`U+0020`), and a
  truncated JSON shows as `finish_reason: length`. The prompt must contain the word "json".
  Docs \[/guides/json_mode]
- `/responses` `text.format` takes `text`, `json_object` or `json_schema` — full schema enforcement on this route.
  Docs \[/api/create-response]
- The `/responses` strict grammar (with `strict: true`): optional properties are rejected ("Required properties
  must match all properties in the object"); a `type` array naming `array` is rejected ("unknown variant"); an
  `anyOf:[X,null]` projection compiles and answers with a correct null. Probe. The scrub that produces that
  projection is the `strict-compatible` profile in `packages/contracts/src/inference/wire-subset.ts`.
- With `strict` omitted the `/responses` route serves the unprojected schema as advisory only and enforces nothing.
  Probe. The Vercel responses model sets `strict: strictJsonSchema ?? true`, so strictness defaults on there too.
  Package.
- A `strict: true` on a tool is accepted on `/responses` and measured merely suggestive (4/4 clean strict runs).
  Probe.

## Sampling, limits, caching

- `temperature` `[0, 2]`; `top_p` `(0, 1]` — the server's own range errors state both. The `/responses` reference
  prints `top_p` as `>= 0`; the route's live error keeps the exclusive bound. Docs, Probe.
- `stop`: at most 16 sequences, each at most 512 bytes; honored on chat, silently ignored on `/responses`.
  Docs \[/api/create-chat-completion], Probe.
- `max_tokens`: 1 to 393216; default 8K non-thinking, 64K thinking, 128K at effort `max`. `/responses`
  `max_output_tokens` counts reasoning tokens too. Docs \[/api/create-chat-completion, /api/create-response]
- `stream_options` requires `stream: true` or the API returns 400. Docs \[/api/create-chat-completion]
- Context caching is automatic, account-wide, no request knob; hits arrive in
  `usage.prompt_cache_hit_tokens` / `prompt_tokens_details.cached_tokens`. On `/responses` hits land in
  `usage.input_tokens_details.cached_tokens`. Docs \[/guides/kv_cache], Probe.
- The cache page states no minimum prompt length and no unit. Probe: a repeat of an identical prompt hit nothing at 256
  prompt tokens and below, and hit 124 of 258, 126 of 260, 128 of 276, 256 of 420 and 384 of 624. The uncached tail was never
  under 134 tokens, and the cached share was 124, 126, 128, 256 or 384. See "Cache hit sizes" below.
- `user_id` (chat `user_id`, `/responses` `user`): at most 512 bytes, `[a-zA-Z0-9_-]`; a concurrency-isolation
  key. Docs \[/quick_start/rate_limit]
- `logprobs` and `top_logprobs` (0 to 20) ride chat, FIM and `/responses`. Docs \[/api/create-chat-completion, /api/create-completion, /api/create-response]

## Document parsing

A document reaches the model only as the `file_id` of a parsed upload. File content or a file URL in a chat request is not supported. Docs \[/guides/document_parsing, /guides/files_api, /api/create-file]

- Upload: `POST /files`, `multipart/form-data`, with `purpose` sent before `file`; a `purpose` after `file` answers `400`. The Anthropic-compatible `POST /anthropic/v1/files` takes the same upload under `anthropic-beta: files-api-2025-04-14`.
- Purposes: `text_recognition` gives the model the text only; `rich_layout_recognition` also gives it the figures, cropped at their places, which bill as image input and count toward the images-per-request limit; `user_data` takes plain text, spreadsheets and ebooks unparsed and unbilled (32 MiB per file, 8 MiB of text). A PDF, Word or PowerPoint file sent as `user_data` answers `400`.
- Reply: the file object `{ id, object: "file", bytes, created_at, filename, purpose }`, with `expires_at` only when the upload set `expires_after`. The id has the form `file-api-…`. No field states the page count: the upload reply, `GET /files/{file_id}` and the response headers carry none, `GET /user/balance` answers only the balance in cents, and `GET /user/usage` answers `404`. Probe. The parse charge is therefore the page count of the bytes at the File Parsing price, recorded as an estimate.
- The reply arrives only after the parse, and nothing is sent while it runs. The upload must finish in 120 s (`408`), and the parse in 120 s more (`504`). A client that disconnects still gets the file stored and billed.
- Other answers: `413` past 100 MiB, `429` past 15 document uploads in progress per account, `500` for an incomplete parse, `503` when busy. A document holds at most 1,000 pages.
- Files belong to the account: every key of the account reads them. Neither the original nor the parse result can be downloaded. A file without `expires_after` is kept permanently.
- Billing: once per parsed page at upload, only on success, at the File Parsing price of $0.225 per 1,000 pages. A chat request that names the file bills its input tokens and never bills the parse again. Docs \[/guides/document_parsing, /quick_start/pricing]
- Referencing parts, `deepseek-flash` only: Chat `{"type":"file","file_id":"…"}`, flat rather than nested under `file`; Responses `{"type":"input_file","file_id":"…"}`; Messages `{"type":"document","source":{"type":"file","file_id":"…"}}` under `anthropic-beta: files-api-2025-04-14`. Messages also takes a `document` block with a `text` source inline.
- A request names at most `20` documents and 8 MiB of their text; a repeat of one `file_id` counts again. Past either limit, or past the context window, the request answers `400`; a document is never truncated.
- A parsed document cannot ride as an image: a `file_id` from either parsing purpose in an image block answers `400`.
- Lookup: `GET /files/{file_id}` answers the file object. The docs state no answer for an unknown id, and none for a chat request naming one. Docs \[/api/retrieve-file]

How orbweaver uses it (`packages/inference/src/roles/document-upload.ts`):

- A PDF uploads once per key, document and purpose; the id and the estimated charge land together in `document_uploads` and the spend ledger. A row with no saved key uploads nothing: the PDF is left out and the turn says so under `document_needs_key`.
- A stopped turn ends at once, but its upload runs on to its own deadline and is recorded, because the vendor bills it anyway.
- Replacing a key's secret drops its stored ids, because the new secret may belong to another account. An upload that finishes after the replace keeps its charge and no id.
- A refused request of a kind a missing file answers with (`invalid`, `model_unavailable`) that reused a stored id looks the id up, whatever shape the id has, as one encoded path segment. A `404` forgets the id, and the turn is sent once more with a fresh upload. The `404` follows the OpenAI Files convention, since the docs state none.

## Pricing

Per 1M tokens, in USD. Off-peak is half the peak price. Docs \[/quick_start/pricing]

| Model | Cache hit | Cache miss | Output |
| - | - | - | - |
| `deepseek-flash` | 0.003 off-peak, 0.006 peak | 0.15 off-peak, 0.30 peak | 0.60 off-peak, 1.20 peak |
| `deepseek-v4-pro` | 0.022 off-peak, 0.044 peak | 0.66 off-peak, 1.32 peak | 1.98 off-peak, 3.96 peak |

- Peak hours are 01:00 to 04:00 and 06:00 to 10:00 UTC, Monday to Friday, except Chinese public holidays.
- The legacy Flash ids bill at the Flash price.
- The curated rows in `packages/inference/src/capability/sources/curated/deepseek.ts` state both rates, the peak hours as `TokenPricing` windows. Chinese public holidays are not computed, so a holiday turn in peak hours is estimated at the peak price.

## Top-level `verbosity`

`/v1/chat/completions` accepts a top-level `verbosity` field and drops it in silence: the value `bogus` answers 200, and `low` and `high` leave the reply length where the request with no field put it. OpenAI proper parses the same field (`docs/law/openai-api-surface-replies.md`). Probe.

The probe sends the prompt `Explain why the sky is blue.` to `deepseek-flash` with `reasoning_effort: low`, once with no field and once per value. The capture holds each request body without its message, the status, the response id, the error, the usage and the reply length in characters.

```jsonl
{"dated":"2026-12-05","prompt":"Explain why the sky is blue."}
{"request":{"model":"deepseek-flash","max_tokens":600,"reasoning_effort":"low"},"status":200,"requestId":"e9b197a3-cf68-42c3-8007-0019998f517f","error":null,"usage":{"prompt_tokens":37,"completion_tokens":316,"total_tokens":353,"prompt_tokens_details":{"cached_tokens":0},"completion_tokens_details":{"reasoning_tokens":78},"prompt_cache_hit_tokens":0,"prompt_cache_miss_tokens":37},"replyChars":1185}
{"request":{"model":"deepseek-flash","max_tokens":600,"reasoning_effort":"low","verbosity":"low"},"status":200,"requestId":"309c4e11-321f-4386-8d0e-7f757c18dc43","error":null,"usage":{"prompt_tokens":37,"completion_tokens":327,"total_tokens":364,"prompt_tokens_details":{"cached_tokens":0},"completion_tokens_details":{"reasoning_tokens":96},"prompt_cache_hit_tokens":0,"prompt_cache_miss_tokens":37},"replyChars":1131}
{"request":{"model":"deepseek-flash","max_tokens":600,"reasoning_effort":"low","verbosity":"high"},"status":200,"requestId":"b06b2bb0-81e4-447d-a59a-87546f8b6197","error":null,"usage":{"prompt_tokens":37,"completion_tokens":327,"total_tokens":364,"prompt_tokens_details":{"cached_tokens":0},"completion_tokens_details":{"reasoning_tokens":81},"prompt_cache_hit_tokens":0,"prompt_cache_miss_tokens":37},"replyChars":1214}
{"request":{"model":"deepseek-flash","max_tokens":600,"reasoning_effort":"low","verbosity":"bogus"},"status":200,"requestId":"f2ba2b84-d840-4c9e-a0b7-ac1691fbf3fa","error":null,"usage":{"prompt_tokens":37,"completion_tokens":324,"total_tokens":361,"prompt_tokens_details":{"cached_tokens":0},"completion_tokens_details":{"reasoning_tokens":120},"prompt_cache_hit_tokens":0,"prompt_cache_miss_tokens":37},"replyChars":950}
```

## Preset-dialed state round

A tool round dialed from a preset sends the preset's effort and output cap, and no thinking budget. Probe.

- Effort `low` rides as `reasoning_effort: low` and the round thinks (307 reasoning tokens of 784). The tool choice stays `auto`.
- Effort `none` rides as `reasoning_effort: none`, the reply carries no reasoning tokens, and the plan forces `tool_choice: required`, which holds with thinking off.
- `max_tokens` carries the preset's output cap. A cap of 8 ends the reply with `finish_reason: length` and no tool call, and the round flushes as failed.
- DeepSeek states no thinking-budget field, so a preset's budget has nowhere to ride and the wire never carries it.

The probe sends one state round per row from a preset that sets `effort`, `maxOutputTokens` and `thinkingBudgetTokens: 1500` to `deepseek-flash` on the chat route, with the full lite tool surface. The capture holds each request body without its messages and tools, the status, the response id, the finish reason, the usage and whether the round flushed as failed. The run spent under one cent.

```jsonl
{"dated":"2026-12-07","case":"tests/server/domain/rpg/tools/deepseek-state-round.suite.int.test.ts"}
{"request":{"model":"deepseek-flash","max_tokens":4000,"reasoning_effort":"low","tool_choice":"auto","stream":true,"stream_options":{"include_usage":true}},"status":200,"responseId":"8c91e050-18a8-435e-ae1f-76fbf94a1909","finishReason":"tool_calls","usage":{"prompt_tokens":4699,"completion_tokens":784,"completion_tokens_details":{"reasoning_tokens":307},"prompt_cache_hit_tokens":0,"prompt_cache_miss_tokens":4699},"flushedFailed":false}
{"request":{"model":"deepseek-flash","max_tokens":4000,"reasoning_effort":"none","tool_choice":"required","stream":true,"stream_options":{"include_usage":true}},"status":200,"responseId":"ff66a5bb-cebf-4b6f-b990-6ac042d5a92a","finishReason":"tool_calls","usage":{"prompt_tokens":4679,"completion_tokens":482,"prompt_cache_hit_tokens":0,"prompt_cache_miss_tokens":4679},"flushedFailed":false}
{"request":{"model":"deepseek-flash","max_tokens":8,"reasoning_effort":"low","tool_choice":"auto","stream":true,"stream_options":{"include_usage":true}},"status":200,"responseId":"3cee8138-97a1-420b-a1c1-e393f0f0942f","finishReason":"length","usage":{"prompt_tokens":4699,"completion_tokens":8,"completion_tokens_details":{"reasoning_tokens":8},"prompt_cache_hit_tokens":4480,"prompt_cache_miss_tokens":219},"flushedFailed":true}
```

## Errors and in-band signals

| HTTP | Meaning | Vendor's word |
| - | - | - |
| 400 | Invalid request body format | fix per the message |
| 401 | Wrong API key | check the key |
| 402 | Insufficient balance | top up |
| 408 | Upload too slow | retry |
| 413 | Uploaded file too large | reduce |
| 422 | Invalid parameters | fix per the message |
| 429 | Concurrency or QPS limit | pace |
| 500 | Server issue | retry |
| 503 | Overloaded | retry |
| 504 | Gateway timeout | retry later |

Docs \[/quick_start/error_codes]

- Chat, FIM, `/responses` and `/anthropic` limit concurrent requests per account: 2500 for `deepseek-flash`, 500 for
  `deepseek-v4-pro`; a request past the limit answers 429. Docs \[/quick_start/rate_limit]

- Search and Fetch limit queries per second; OCR, ASR and TTS limit requests in flight. Docs \[/api/search, /api/fetch, /api/ocr]

- Other documented 400/422 triggers: input safety review (`Content Exists Risk`; input tokens still bill at the
  cache price), missing replayed `reasoning_content` with tools, `/responses` input over the context window
  (`truncation` is unsupported), `stream_options` without `stream`. Docs \[/guides/safety, /guides/thinking_mode, /guides/responses_api, /api/create-chat-completion]

- Chat `finish_reason` values: `stop`, `length`, `content_filter`, `tool_calls`, plus `insufficient_system_resource`
  (interrupted for server resource) and `aborted` (generation interrupted). Docs \[/api/create-chat-completion]

- `/responses` terminal statuses: `completed`, `incomplete` with `incomplete_details.reason`
  `max_output_tokens|content_filter`, `failed` with `error {code, message}`. Docs \[/api/create-response]

- Safety refusals across routes: chat `finish_reason: content_filter` with empty `content`; `/responses`
  `incomplete` + `content_filter`; `/anthropic` `stop_reason: refusal`. Text already streamed is not withdrawn and
  tokens before the refusal bill. Docs \[/guides/safety]

## Streaming mechanics

- Chat streams end with `data: [DONE]`. `/responses` streams have no `[DONE]`; they end with a
  `response.completed`, `response.incomplete` or `response.failed` event. Docs \[/api/create-chat-completion, /api/create-response]
- Chat usage rides the last content chunk (one element, `finish_reason` set) whether or not `include_usage` is on;
  no usage-only chunk exists. `include_usage: true` puts a null-valued `usage` on every chunk instead.
  Docs \[/api/create-chat-completion]
- `/responses` usage arrives only on the terminal event; earlier events carry `usage: null`. Docs \[/api/create-response]
- `/responses` streams reasoning as raw `response.reasoning_text.delta|done` frames. Docs \[/guides/responses_api]
  The shared SDK chunk union does not model them and drops them silently; the rewriter that maps them onto the
  modeled summary spelling is `packages/inference/src/backends/openai-compat/responses-dialect.ts`.
- Keep-alives: non-streaming waits return empty lines; streams return `: keep-alive` comments. A request that has
  not started inference after 10 minutes has its connection closed. Docs \[/quick_start/rate_limit]

## Anthropic-compatible route

The same key serves `POST /anthropic/v1/messages`. Docs \[/api/create-message, /guides/anthropic_api]

- The provider row states it as the `anthropic-messages` route with the path `/anthropic`. `/beta/anthropic` answers 404, so
  the route hangs off the plain base only. Probe.

- Auth is `x-api-key` or a bearer. Probe.

- The route takes DeepSeek's own ids. A `claude-opus*` name maps to `deepseek-v4-pro` and any other `claude*` name to
  `deepseek-flash`. Docs, Probe.

- A forced or named tool choice holds with thinking off only. `disable_parallel_tool_use` is ignored. `defer_loading`
  serves `deepseek-flash` only. Docs.

- `output_config.effort` takes the same alias map, and thinking blocks replay unchanged. Docs.

- Each model row's `system_prompt_update` capability states whether mid-history `system` rows update the prompt. Docs.

- A trailing assistant row is continued natively (200). Probe.

- `temperature` takes `[0, 2]` with thinking off and on (`2` answers 200, `2.5` answers 400 "the valid range of
  temperature is \[0, 2]"); `top_p` takes `(0, 1.0]` (`0` and `1.5` answer 400); `top_k` answers 200 and has no effect;
  `stop_sequences` holds 16 and a 17th answers 400 "Stop string array too long: 17". Probe.

- `output_config.format` with a `json_schema` answers 200 with plain text: the route enforces no schema. Probe.

- `tool_choice` `any` with a client tool forces the call with thinking off, and with thinking on answers 200 and the
  model replies in text. Docs say 400 there. Probe.

## Cache hit sizes

`deepseek-flash`, chat route, `thinking: {"type": "disabled"}`, `max_tokens` 4, a user row of the numbered words and
`Reply with the word ok.`. Each prompt is unique to its run, sent once to write and then repeated at 6 or 10 seconds.
The capture holds the prompt token count and the cache hit count of each repeat.

```jsonl
{"probe":"cache-units","model":"deepseek-flash","route":"/v1/chat/completions"}
{"promptTokens":104,"repeatHits":[0]}
{"promptTokens":140,"repeatHits":[0,0,0]}
{"promptTokens":220,"repeatHits":[0,0,0]}
{"promptTokens":224,"repeatHits":[0]}
{"promptTokens":256,"repeatHits":[0,0]}
{"promptTokens":258,"repeatHits":[124,124]}
{"promptTokens":260,"repeatHits":[126,126]}
{"promptTokens":276,"repeatHits":[128,128]}
{"promptTokens":300,"repeatHits":[128,128,128]}
{"promptTokens":304,"repeatHits":[128]}
{"promptTokens":420,"repeatHits":[256,256,256]}
{"promptTokens":624,"repeatHits":[384]}
```

## Messages route samplers and structured output

`deepseek-flash`, `POST /anthropic/v1/messages`, `max_tokens` 200 (2000 with thinking on), the user row
`Reply with the word ok.` unless the case names another. The capture holds the case, the status and the first words of
the error or the content block types.

```jsonl
{"case":"temperature 1.5, thinking off","status":200,"reply":"text"}
{"case":"temperature 2, thinking off","status":200,"reply":"text"}
{"case":"temperature 2.5, thinking off","status":400,"error":"Invalid temperature value, the valid range of temperature is [0, 2]"}
{"case":"temperature 1, thinking on","status":200,"reply":"thinking, text"}
{"case":"temperature 2.5, thinking on","status":400,"error":"Invalid temperature value, the valid range of temperature is [0, 2]"}
{"case":"top_p 0.5","status":200,"reply":"text"}
{"case":"top_p 0","status":400,"error":"Invalid top_p value, the valid range of top_p is (0, 1.0]"}
{"case":"top_p 1.5","status":400,"error":"Invalid top_p value, the valid range of top_p is (0, 1.0]"}
{"case":"top_k 5","status":200,"reply":"text"}
{"case":"top_k 0","status":200,"reply":"text"}
{"case":"stop_sequences, 16 entries","status":200,"reply":"text"}
{"case":"stop_sequences, 17 entries","status":400,"error":"Stop string array too long: 17"}
{"case":"output_config.format json_schema, thinking off","status":200,"reply":"text, prose that ignores the schema"}
{"case":"tool_choice any, a weather tool, a weather prompt, thinking on","status":200,"reply":"thinking, tool_use"}
{"case":"tool_choice any, a weather tool, a weather prompt, thinking off","status":200,"reply":"tool_use"}
{"case":"tool_choice any, a weather tool, the ok prompt, thinking on","status":200,"reply":"thinking, text"}
{"case":"tool_choice any, a weather tool, the ok prompt, thinking off","status":200,"reply":"tool_use"}
{"case":"tool_choice none, a weather tool, a weather prompt, thinking off","status":200,"reply":"text"}
{"case":"ds-probe4, 2026-12-05: a trailing assistant row, on deepseek-flash and deepseek-v4-pro","status":200,"reply":"the assistant row is continued natively; each model answers by its own id"}
```

## Endpoints not modelled

These endpoints share the key and the base. No route or capability row reads them.

| Endpoint | Path |
| - | - |
| FIM | `POST /beta/completions` |
| Files list and delete | `GET /files`, `DELETE /files/{id}` |
| OCR | `POST /v1/tools/ocr` |
| ASR | `POST /v1/tools/asr` |
| TTS | `POST /v1/tools/tts` |
| Search | `POST /v1/tools/search` |
| Fetch | `POST /v1/tools/fetch` |
| Balance | `GET /user/balance` |

## Shared SDK transport (@ai-sdk/openai, versioned in the workspace catalog — `pnpm-workspace.yaml`)

The `/responses` runner drives the vendor through the shared OpenAI responses model class. These are that
class's standing behaviors for ids outside its own catalog — they decide what the vendor ever sees.

- Only ids matching the o-series or `gpt-5+` patterns count as reasoning models. Any other id gets its whole
  `reasoning` body object dropped, effort included, with per-option warnings. The runner re-injects the object
  at the fetch boundary (`packages/inference/src/backends/openai-compat/responses.ts`).
- Setting an effort also silently sets `reasoning.summary` to `detailed`. DeepSeek accepts `summary` and
  generates none. Docs \[/guides/responses_api]
- `store` defaults to `true`; the runner sends `false` explicitly
  (`packages/inference/src/backends/openai-compat/responses.ts`).
- `strictJsonSchema` defaults to `true`; structured sends the plan's value explicitly
  (`packages/inference/src/plan/structured.ts`).
- An off-catalog id gets `systemMessageMode: "system"` by default — role `system`, mid-history system rows
  passed through in place. The runner pins the mode anyway
  (`packages/inference/src/backends/openai-compat/responses.ts`).
- A named `tool_choice` is never validated client-side; the server decides it.
- Stream events: an event type outside the modeled set is parsed loosely and dropped with no error. Only
  `reasoning_summary_part.*` and `reasoning_summary_text.delta` are modeled for reasoning, so raw
  `response.reasoning_text.*` frames are dropped unless something rewrites them first — see
  `packages/inference/src/backends/openai-compat/responses-dialect.ts`. A modeled type that fails its schema
  becomes a stream error instead.
- An error frame seen before the first output event throws as an HTTP-shaped failure with a status guessed
  from the error code; after the first output it becomes an in-stream error.
- The non-streaming path validates the full response union with no unknown-type fallback: one unmodeled output
  item type fails the whole call. The streaming path degrades instead, so streaming is the sturdier read of a
  foreign server.
- Reasoning parts replay only when they carry the server's `itemId` or encrypted content; a bare reasoning part
  is dropped with a warning. DeepSeek needs neither — its replay measured lenient (Probe) — and the runner
  replays the text inside ordinary assistant content, not as reasoning items.
