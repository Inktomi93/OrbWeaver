---
kind: plan
status: active
updated: 2026-12-04
rank: 21
---

# Model-keyed capability facts, routes, and the axes above them

## Goal

A fact about a model is stated once and read by every route that serves it, with its source shown. A route states only what genuinely differs about that route. A provider is data, a protocol is a table entry, and an axis that has a send-side spelling is a pure planner that returns the one request a route can carry or every reason it cannot — so the next provider, model, route or axis is a data change, never a new branch. Limits, price and token counting are data or a planner, never a branch.

The work is a rebuild of `packages/inference` **beside** the current one, swapped whole when parity is proven. It spans too many sessions to do in place without leaving a half-migrated package in the live path, and the staging rule (decision 14) forbids hiding that behind a flag.

## The one shape this plan deletes

Every defect found while writing it is the same defect from one of two ends: **a caller states something and nothing carries it**, or **a provider states something and nothing reads it**. In both, the system cannot tell **"not asked for"** from **"asked for and lost"** — and a surface renders the second as the first, because silence looks like success.

It recurs because every layer's default is to ignore what it does not model: the contract's `strip()`, the SDK's `unknown_chunk` catch-all, the backend's `aspectRatio: undefined`, the planner's absent field, the `valuesOf` that drops an absent fact. None of those is wrong on its own. Together they guarantee that a stated intent can vanish with no witness anywhere.

The rule is one sentence: **every stated thing has a witness — carried, or refused by name; every reported thing has a reader.** That is why the record keeps every attempt, why a refusal carries its kind, why an unmodelled frame fails loudly (decision 18), why the SDK's `warnings` array is forwarded rather than discarded, why a vendor's block reason is read (4692), and why a capability leaf with no reader is scheduled for deletion (4662) instead of being left as a promise.

**How rigor handles it: a table per seam, not a reminder.** Three seams drop things, so there are three tables, and each is written so a new member fails `tsc`:

```ts
// 1. What a request can state → what each wire does with it.
const IMAGE_FEATURES = ["prompt", "negativePrompt", "n", "size", "aspectRatio", "seed", "edit"] as const;
type UnlistedImageField = Exclude<keyof ImageGenerateRequest, (typeof IMAGE_FEATURES)[number]>; // must be never
type Witness = "carried" | `dropped: ${string}`;
const OPENAI_IMAGES_WITNESS = {
  prompt: "carried", negativePrompt: "carried", n: "carried", size: "carried",
  aspectRatio: "dropped: the images API has no ratio channel", seed: "dropped: the images API has no seed channel",
  edit: "carried",
} satisfies Record<(typeof IMAGE_FEATURES)[number], Witness>;
```

One case per wire walks the table: every `carried` feature appears in the captured body, every `dropped:` feature appears in the returned warnings. A new field on the request fails the `Exclude` check; a new wire fails the `Record`; a lying verdict fails the walk.

```ts
// 2. What a vendor reports → who reads it.
const VENDOR_METADATA = ["promptFeedback", "safetyRatings", "blockReason", "continuationToken", "serviceTier"] as const;
const VENDOR_READERS = { promptFeedback: "read: google/usage", safetyRatings: "read: google/usage", … } as const;

// 3. What a stream can carry → mapped or refused, never skipped.
const FRAME_KINDS = ["text", "reasoning_text", "reasoning_summary", "tool_input", "tool_call", "response", "error"] as const;
const FRAME_HANDLING = { reasoning_text: "mapped: responses-dialect", … } as const;
```

The third is the one decision 18 enforces at runtime: a frame kind that is not in the table is a **named refusal**, so the table is the allowlist and silence cannot happen. The second is what 4692 fills in: a field we know a vendor reports but do not read says so, in one place, with the reason.

That is the whole mechanism: **derive the list from the type, make the verdict a total `Record`, walk it in a case.** The list is not a second home — it is the type, enumerated, and the `Exclude` check proves it.

**Its check is a case per wire, not a lint rule.** No linter can see that a returned warning was ignored, or that a caller's field was dropped two layers down; the only proof is a case that states the thing and asserts a named warning or refusal rather than an empty result.

## Standing authorizations, and what you must not re-invent

**The owner has granted these standing, not per task.** A later author does not need to ask again:

- **Live provider calls** with the operator's probe keys, on the cheapest listed model, a handful of tokens, read-only. A live observation is a **primary source** for the parity harness's `expected` column, so a probe that answers a question the code cannot is in scope.
- **The local engines on this box** — llama-swap on `:8900` and whatever it serves — for tokenize, chat and stream probes.
- **Read-only probing of a provider's API shape** whenever a documented field is in doubt.
- Not granted: pushing, `pnpm sync`, spending beyond probe cents, or changing anything in a provider account.

**Known state of the operator keys.** The direct OpenAI probe key is **expired**. OpenAI-family models are measured through OpenRouter (`openai/gpt-6.2-sol`), which 4635 already ruled as the only cell; a direct-key cell stays unmeasured until a fresh key exists, and its absence is not a gap in a table that never claimed it. And an **expired** key is not an **absent** one: `skipIf(KEY === null)` will not skip it, so a live suite must treat a 401 or 403 as *"key unusable"* and skip with that reason — otherwise a dead key reads as a product failure, which is the same mistake as the stale model id in 4695.

**The one key reader.** `tooling/src/floor/process/operator-keys.ts`: `readMainEnv()` parses the main checkout's env file, `operatorKey(name, mainEnv)` takes the value with the process env winning and an empty string counting as absent, and `PROVIDER_KEY_NAMES_BY_PROVIDER` is the provider-to-env-name table. **Nothing there prints a value**, and neither does anything you write. A test may import it — `tests` already import `@orb/tooling/floor/...`. Never read an env file by hand, never echo a key, never put one in a commit, a report or a message.

**The live-suite pattern.** Tag the case `@live` (only `E2E_LIVE=1` runs it), read the key through the operator reader, and `test.skipIf(KEY === null)`. **A suite that reads `process.env` directly skips in silence** in a worktree with no env file — which is how `tests/inference/live/literouter.int.test.ts` sat unrun. It now uses the operator reader, and its first real run found two live defects immediately.

**Do not hand-roll these; each has one home:**

| need | the existing thing |
| - | - |
| a scripted provider reply | `finiteReplies` (`@orb/testkit/iso`) |
| an operator key | `readMainEnv` + `operatorKey` |
| an outbound request | `wrapFetch` (`backends/v4/fetch.ts`) — `no-raw-egress` refuses a bare one |
| a cache plan | `explicitCachePlan` / `automaticCachePlan` |
| image byte normalisation | `createImageNormalizer` |
| a folded knob set | `effectiveKnobReadings` |
| a closed set with total dispatch | `as const` tuple + mapped `Record` + `assertNever` |
| a planned file move, an import rewrite | `move-module-files`, `rewrite-import-specifiers` |
| the work board | the `board_*` tools in a primary session, `pnpm doc` elsewhere |
| a dead-member sweep | `pnpm unwired scan` / `hits` |
| a tree or env inventory | `proj-tree`, `proj-stats`, `env-names` |
| a session's own tool use | `agent-trace` |
| a property generator | `tests/support/node/arbitraries/{kit,server,buddy}` |

**And the rule behind the list: before writing a helper, search for it.** If it exists, call it. If it exists and is wrong, fix it there. A second implementation is the defect this plan keeps finding — it is the same shape as the silent drop, with the knowledge split across two homes.

## Vocabulary

These words are used precisely; keep their meaning.

- **Server** — a provider row: base URL, auth, catalog, one credential, the server-level features, and the **route entries** it offers.
- **Route entry** — one wire on the row: `{ wire, dialect, apis, serves?, apiFeatures }`. A server that speaks several protocols is several route entries, and each `api` in one entry shares that entry's api features.
- **Wire vs api** — a **wire** is the transport family and the code: `openai-compat`, `anthropic-messages`, `google-generative-ai`, `agent-sdk`, `local-light` (`contracts/src/inference/wires.ts:10`). An **api** is the endpoint inside it (`apis.ts:16`): `chat-completions`, `responses`, `agent-sdk`, `anthropic-messages`, `google-generative-ai`. Four of the five wires carry one api whose value repeats the wire name; only `openai-compat` has two, and that is the only place the distinction does work today. The wire names are historical and renaming one is a data change across rows, seeds and cells for no behaviour, so they stay.
- **Route key** — `(provider, wire, api, nativeChat, samplerEnvelope)`: what one endpoint does, and the key every route-scoped fact is stored under.
- **Model key** — what the model *is*, independent of any route: canonical id with dotted, dashed and dated spellings folded, and an alias resolved to its target for facts while the alias id still resolves.
- **Serving** — a router's choice of upstream provider for one request. **Not a key.** Labelled on the fact and in explain; a pin narrows a request, never a stored record.
- **Fact** — one capability leaf for one model and route: its value and **every attempt** that touched it in the order they were tried (`{source, value, outcome, won}`). An attempt's outcome is `stated`, `catalog-miss` or `absent` — the two the explain contract already uses plus absence (`capability/explain.ts:44`). A derivation is an attempt whose source is a derivation stage; there is no separate `derived` field. A fact is reached by **key or selector, never by a dotted path**.
- **Tier** — the evidence ladder (a price tier is a different word): `declared > measured > advertised > curated > sibling-route > family-floor > kind-floor`. `EVIDENCE_TIERS` carries six (`contracts/src/inference/evidence.ts:16`, bottom `kind-floor`); `sibling-route` is 4668's addition.
- **Planner** — a pure function per axis that has a send-side spelling: **the candidate spellings this route can carry, or every named reason it cannot.** It proposes; compose decides.
- **Selector** — the same search one level up: compose per route entry, and the first route in provider order that yields a plan. Not a second decision procedure.
- **Parity** — the new package reproducing the old one's resolved values and wire bodies for everything the old one already did, measured by a harness rather than judged.

## Where the package is going, and why it is built beside

The revamp adds four things the current tree has no home for: a model key, a route entry with a selector, a planner per axis, and the fact record. Adding them beside nine existing areas is how one package becomes eleven siblings that import each other. It is a second workspace package, `@orb/inference-next`, renamed to `@orb/inference` at the swap (decision 15); **ADR 0015 names that temporary package** for the length of the build, so it never sits outside the ruling that governs package layout.

```
src/
  index.ts  deps.ts        the door and the composition seam
  contract/                internal types — the floor
  identity/   NEW          model key, route key, alias fold (4666); pure, kit only
  capability/              record.ts (4667), synthesize, floor, families, explain, sources/{advertised,curated,measured}
  catalog/                 discovery: detect, endpoint, google, keys, listing, mirror, openrouter, rows
  plan/       WAS structured/   one file per axis: structured, reasoning, turns, cache, sampling, media, tokens,
  │                             plus request.ts — today's resolve-chat, the knob builder, a floor function
  route/      NEW          route entries, api selection, the selector (4651, 4641)
  resolve/    ABSORBS funnel/  task to resolved request: task, chat, embed, side-gen, coherence, precedence,
  │                             availability, behave-as, heal, operation-capabilities, index
  roles/                   task-level clients: chat, side-gen, structured turn, executor
  backends/                registry/ folds in as dispatch.ts + index.ts — the one dispatch point
    agent-sdk/             the SDK host, including the six modules loose at src/ root today
    │                      (catalog, env, executable, execution, log, runner)
    anthropic-messages/  google/  http/  local-light/  openai-compat/  v4/  wire/
```

```

**The filing rule is three tiers, not a ladder.** No linear order fits today's code: fifteen files in `backends/` import upward (`#funnel` 8, `#structured` 5, `#roles` 4, `#catalog` 3, `#capability` 1), plus `catalog → backends` in three and `structured/plan.ts → funnel/resolve-chat`. Two cycles exist: `catalog ↔ backends`, and `roles → registry → backends → roles`.

```

SHELL   roles > resolve > route > catalog          may import the wire and the floor
────────────── cut ──────────────
WIRE    backends                                   may import the floor only
────────────── cut ──────────────
FLOOR   plan > capability > identity > contract    imports kit and contracts, and itself

```

That is why the target is built beside rather than moved inside: in a fresh package the order is green from the first commit, and the two edges that need removing are simply never written. In the current package they would have to be removed before the rule could be turned on at all. Each edge's rule lands with the stage that removes its last violating file.

**What decides the details, and it is not negotiable:**

- **`package-parent-climb`** (`.dependency-cruiser.ts:2646`): a relative import inside a package's `src` climbs at most one directory; deeper is `#src/` or the module's front door. **`package-subpath-crossing`** (`:2639`) refuses an aliased `#src/` import into anything but a grouping file or an `index.ts`. Note what it does *not* do: a relative one-directory import into another area's internals is legal and used today (`resolve/resolve-task.ts:36-54` reaches twelve capability internals), so an area's `index.ts` is a front door, not a wall.
- **`GROUPING_DIRS.inference` is `["backends", "contract"]`** (`:83`). A grouping directory's files are importable individually; a non-grouping area is reached by its `index.ts` or a one-climb relative import. `plan/` joins that list, and **ADR 0015 is amended to say so** — it said every importable module is a directory with an `index.ts` and "never widen either exception by analogy", and a per-axis planner is a widening with a reason (a caller names the planner it needs, so the file is the door and adding an axis edits no list). The amendment also names `inference-next` as the temporary package, so the build is inside the ruling rather than beside it. The alternative, a `plan/index.ts` barrel, becomes a hand-maintained list of planners.
- **The order belongs in `LAYER_DIRECTION`** (`:277`), which carries ui, client and server tiers today and has no inference block. `moduleShapes`' catch-all already makes a new non-grouping area all-internal, which is the safe default.
- **The workspace rows a second package needs**: the dependency-cruiser cake and `SUBPATH_MODULES` list (which names packages by hand, `:201`), `GROUPING_DIRS`, knip's workspace entry, the tsconfig program, and a `tests/<pkg>/` mirror. The fifteen `TEST_CONSTANT_HOMES` and six `SUBPATH_LEAF_IMPORTERS` entries are **per-file admissions that name paths, not packages**: a file that moves (anything under `backends/http/`, `backends/v4/`, `backends/wire/` whose planning moves to `plan/`) needs its row repointed, and one that stops existing needs its row deleted. They are not untouched, and treating them as a package row is how a test ends up admitted to a path that no longer holds the constant.

**A package is born inside its rules, not linted later.** The scaffold's first commit adds the new package to *every* rule that names packages by hand — eslint's named lists, dependency-cruiser's cake and subpath rows, `GROUPING_DIRS`, `PACKAGE_DOORS`, the tier block, the credential firewall, the test-mirror rows, knip with entry exports, the tsconfig programs, and biome's naming entries — while the tree is still empty, so every rule is green at zero and the first file is written under all of them. It carries **no exemption from the old package**: the old one is missing knip's entry-export read and classifies two of nine areas, and inheriting either would reproduce the hole precisely where nobody is looking. The manifest declares contracts and kit and nothing else, so the dependency law is enforced from the first byte. A package that grows first and is linted second loses the only thing that would have shaped it.

**What the SDKs already give us**, read off the installed packages at our pins (`ai` 7.0.148, `@ai-sdk/provider` 4.0.31, `@ai-sdk/openai` 4.0.99, `@ai-sdk/openai-compatible` 3.0.75, `@ai-sdk/anthropic` 4.0.85, `@ai-sdk/google` 4.0.102, `@openrouter/ai-sdk-provider` 3.1.0):

| package | per-call options it already accepts |
| - | - |
| `@ai-sdk/openai` | `reasoningEffort`, `reasoningSummary`, `textVerbosity`, `promptCacheKey`, `parallelToolCalls`, `logprobs`, `topLogprobs`, `store`, `serviceTier`, `structuredOutputs`, `metadata` — and it ships **separate option types per endpoint** (`openaiLanguageModelChatOptions`, `…CompletionOptions`, `…ResponsesOptionsSchema`, plus Responses-only system-message and tool-result option schemas) |
| `@ai-sdk/anthropic` | `cacheControl` per content part, `thinking`, `serviceTier`, `metadata`, and a batch API |
| `@ai-sdk/google` | `cachedContent`, `safetySettings`, `structuredOutputs`, `serviceTier`, `thinking` |
| `@ai-sdk/openai-compatible` | `includeUsage`, `metadata` |
| `ai` | `wrapLanguageModel`, `extractReasoningMiddleware` and the middleware types the openai-compat backend already uses |

Five consequences, and they tighten the plan rather than loosen it:

1. **The SDK itself splits options per endpoint.** `openaiLanguageModelChatOptions` and `openaiLanguageModelResponsesOptionsSchema` exist as different types, which is the strongest confirmation available that the api is a real axis and that a wire-keyed table cannot answer a carriage question.
2. **`cacheControl` (Anthropic) and `promptCacheKey` (OpenAI) are SDK-level spellings.** The cache planner should produce *those*, and our builder should place content parts rather than invent keys. Google's `cachedContent` likewise exists as a provider option, which is exactly the reference half we already validate — and the SDK does not create a resource either, which is the decision against owning that lifecycle restated by the vendor.
3. **`reasoningEffort`, `reasoningSummary` and `textVerbosity` are all provider options.** The reasoning planner's job is therefore to choose among spellings the SDK already types, not to carry literals.
4. **`structuredOutputs` is a per-provider option** on OpenAI chat and Google, sitting beside our `strictJson` feature. 4660 must reconcile the two rather than add a third switch.
5. **Responses has its own system-message and tool-result option schemas.** The turns planner (4669) has an SDK handle for the exact case — a mid-conversation system row on the Responses api — that today it would have to spell, which is a reason to read those schemas before designing the turns plan.

**Debugging a route, before we need it.** The vendors are not equivalent here, and almost all of the useful tooling is ours:

| vendor | what it gives you when a turn goes wrong |
| - | - |
| **OpenRouter** | the only one that echoes anything: `debug.echo_upstream_body` returns the forwarded body as the stream's first frame, and we already parse it and strip the api key (`tests/inference/backends/v4/wire-capture-echo.test.ts`). `reasoning_details` replays through `providerMetadata.openrouter` |
| **OpenAI** | no echo. `/responses` takes `include` and `store` (server-side state) and `metadata` for tagging; reasoning replay needs `include` with the encrypted content |
| **Anthropic** | no echo. `anthropicBeta` opts into previews; the metadata carries `signature`, `redactedData`, `safeguards`, `iterations` and `contextManagement` |
| **Google** | no echo. `promptFeedback.blockReason`, `safetyRatings`, `groundingMetadata` and `continuationToken` are *the* answer when it refuses — and **none of them is read anywhere in the package** (4692) |
| **compatible / local** | no echo. `transformRequestBody` and `metadataExtractor` are the two hooks a row can use to see or shape a body, and we already use the second |

What we have is better than an echo and it already exists: a `WireCaptureSink` in the backend contract, capture in `backends/v4/fetch.ts` and `http/turn-span.ts`, a spill directory, a ring the buddy trace joins by step, and the bug-report capture window. Three things are missing, and they are the three that make the difference between "we can debug" and "we can debug in an hour": the switch is **server-wide** rather than per route (4693), the vendor's **refusal metadata** is unread (4692), and an unmodelled **frame** used to disappear (decision 18, 4691).

**Three things the surface read settled, and none of them is a preference.** They are the reason three "hand-rolls" are not laziness:

- **The factory is a route fact.** The OpenAI row's chat route is built by the *compatible* factory, which types none of `promptCacheKey`, `serviceTier`, `logitBias`, `user`, `prediction` or `safetyIdentifier`; the same row's `/responses` route is built natively and already receives the cache trio (`backends/openai-compat/responses.ts:99-111`). So one server has two routes built by two SDKs, and only one can express its own options (4689). Which factory builds a route belongs with the wire and dialect in the route's data, not in a branch inside `model.ts`.
- **The error taxonomy is necessary.** No installed provider ships an error class at all — a scan for a class declaration across the four provider sources finds none, while the spec has nineteen — and the one generic predicate available, `isAbortError`, counts a `TimeoutError` as an abort, which would re-bill a cancelled turn. There is nothing to catch, and the only thing there is would be wrong.
- **Rerank has to be a plain POST.** The spec defines `RerankingModelV4`, and no installed provider implements it. The hand-roll is the only path (4676's neighbour in `backends/openai-compat/rerank.ts`), not a shortcut.

And one gap the same read found: **`inputExamples` is authored, passed into the V4 call, forwarded natively by Anthropic, and read by neither the compatible SDK nor our writer** — so every non-Anthropic wire ships a tool with its examples dropped and no warning (4688).

**Where we hand-rolled something the SDK already generalises.** `@ai-sdk/provider` exports a complete prompt model — `LanguageModelV4Prompt`, `LanguageModelV4Message`, `LanguageModelV4Content` and its parts (`…TextPart`, `…ReasoningPart`, `…ToolCallPart`, `…ToolResultPart`, `…FilePart`, `…CustomPart`, `…ToolApprovalResponsePart`), `LanguageModelV4ToolChoice`, `…FunctionTool`, `…ProviderTool`, `…ToolCall`, `…ToolResult`, `…ToolResultOutput`, `…Usage`, `…StreamPart`, `…FinishReason`, `…Middleware` — plus `isJSONObject`, `isJSONArray`, `isJSONValue` and `getErrorMessage`. We declare our own in `contract/chat.ts`: `ChatHistoryMessage`, `ChatContentPart` with its `tool-call` and `reasoning` arms, `ToolChoice`, `WireTool`, `ChatToolDefinition`, `ChatToolOffer`, `ToolCallPart`, `ReasoningContentPart`, `ContextUsage`. The backends already import `LanguageModelV4CallOptions`, so they take our model, convert it at the call boundary, and hand the SDK its own. **That is a parallel prompt model and up to five conversion sites, and the port should adopt the generic**: ours survives only where it carries something the SDK's does not — the per-participant `name`, tool provenance, and the agent seed blocks — as an extension of the SDK type rather than a second union. What stays ours, deliberately, is the **request** side: `OpenAiCompatChatRequest`, `ResponsesChatRequest`, `AnthropicChatRequest` and `GoogleChatRequest` exist because the route's spelling is ours and the SDK is the transport, which is the plan's thesis and not duplication.

**The error taxonomy stays ours, with a stated reason.** `ProviderError` and `ProviderErrorKind` (`contract/errors.ts:52`) sit beside the SDK's seventeen error classes because the kind exists to *classify for retry and refusal*, not to parse a vendor body; the SDK's `APICallError.isRetryable` is an input to that decision, never the decision. The port must prove the mapping rather than re-derive it.

**Build beside, swap whole.** The new package consumes the same `@orb/contracts`; nothing in the app imports it. Its only consumer until the swap is the parity harness, so there is no dual path, no alias, no flag and no second reader in production — a build, not a migration. **Every application import says `@orb/inference` for the whole build**: before the swap it resolves to the old package, after it to the renamed new one, so the swap is a directory and a package name, never a specifier rewrite. If the swap ever needs a codemod over application imports, a production file reached the new package during the build and the condition was already broken. The swap deletes the old package in the commit that adopts the new one, so a second package cannot outlive its purpose. **And after stage 0, no commit touches `packages/inference/` until the swap deletes it** — a tidy-up there is throwaway work, and the bar is a rule rather than a reminder.

## What is inference, and what is not

**The test:** inference answers *"can this route carry this, and how does it spell it."* The domain answers *"what should be sent."* Everything the domain decides arrives at inference as data; everything inference decides is a fact or a plan. One question settles a borderline case: **would a different model change this line?** If no, it is not inference's.

| concept | where it lives | why it is not inference |
| - | - | - |
| **turns, as content** | `server/src/domain/chat/assembly/` — 19 modules: world info, macros, speaker cards and stamps, role squash, persona per turn, names, injections, sections, shape | this decides who speaks and what they say. Inference receives an **assembled** history (`inference/src/contract/chat.ts:41,237`), it never builds one |
| **turns, as capability** | `generation.turns` in contracts and the turns planner (4669) | this is what the route accepts — a mid-conversation system row, prefill, a role floor — and the spelling of each is the route's |
| **the history fit** | `domain/chat/assembly/{history-budget,budget}.ts` | the policy of how much to send is the chat domain's; inference supplies the numbers it fits against, and the count (4686) |
| **tool execution** | `server/src/domain/tool-use/` | running a tool and holding an approval is a domain; the tools capability and the tools request are inference's |
| **the connection lifecycle** | `server/src/domain/connection/` | a user's server, key, bindings, admin rows and the boot rehash are app state; inference is handed a resolved connection |
| **memory** | `server/src/domain/chat/memory/` | digest and recall are features; "memory" never means context compaction |
| **the buddy's shell** | `packages/workbench/` | a permission-locked child process (D363), server-only, injected through `deps.ts` |
| **the token estimate** | `kit/src/tokens` | labelled, never billing truth; the count planner (4686) is inference's because the mechanism is the route's |
| **the preset axis** | `contracts/src/preset` | postures are product settings; a route says whether it honours a knob, never which posture to want |
| **plugin authoring** | `plugin-sdk`, `plugin-toolchain`, `showcase-plugins`, `default-content` | authoring and shipped content, not a request |
| **the embedding identity hash** | `server/src/primitives/embedding-generation/` | the selection of space facts belongs beside the leaf set (4676); the row and the re-derive stay with the database |

**"Floor" means three things here, and only one is inference.** The capability ladder's bottom — `kind-floor`, `family-floor` (`capability/floor.ts`, `sources/family-floor.ts`) — is inference. The layering rules `ui-lib-tokens-floor`, `client-lib-floor`, `tooling-shared-floor` are dependency-cruiser. And `tooling/src/floor/` is the repo's verification floor — testing, typescript, verdict, git, paths, host, process, instrument, artifacts, prose, variant-matrix — what a lane runs before it reports, and nothing to do with models.

**Three things outside the package stay there, and the reason is the dependency direction:**

- **`contracts/.../capability/reads.ts`** (thirty accessors, `requirementMet`) and **`wire-limits.ts` + `wire-subset.ts`** (the grammar engine). Contracts depends only on kit, consumes all three itself (`refinery/core.ts`, `features.ts`, `capability/generation.ts`), and the client may import contracts and nothing above it. An engine contracts calls cannot live above contracts.
- **`kit/src/model-name`** is a display matcher: *"Nothing routes, resolves, or persists on this string."* The identity key (4666) must not fold into it; it reads a hosted route, an org/repo ref and a local weights path, and is deliberately lossy about all three.
- **`inference/src/contract/chat.ts`** owns `ToolChoice` and `WireTool` while `toolsCapabilitySchema` lives in contracts. That split is the boundary working: the client is shown what a route accepts, only the server builds a request.

The rule: a thing moves down toward the data, never up toward the caller. When a move looks natural and the graph forbids it, the answer is a new home for the *caller*, not an exception for the import.

## What we have, verified

The evidence ladder and partial statements (`contracts/src/inference/evidence.ts`, `capability/synthesize.ts`). `EndpointFeatures`, folded from provider, behaved row and the connection's declared block. Route-keyed capability cells (`match`: provider, wire, api, nativeChat, samplerEnvelope, model-or-ids). Per-route advertised tiers with written trust rules. A catalog mirror with identity in it (`canonical_slug`, `alias_target`, `aliasOf`). Discovery for OpenRouter, openai-compatible endpoints, llama.cpp, LM Studio and Google. `factsModel` on the wire. A plan/send split already used by three axes: `structured/`, `explicitCachePlan` (`backends/wire/cache-control.ts:21`) and `image-normalize`. `applied-effort` is a read-back, not a planner; the reasoning policy lives in `funnel/resolve-chat.ts`.

Landing as this is written: **4651 is merged** — a row is a server with route entries, the flat authored spelling is an input that transforms to one route, `provider_rows` stores `routes` JSON, `selectRoute` replaces `resolveApi` with a real pin branch, and `Resolved` carries wire and dialect. Its numbered migration (`0046`) is generated on main; until it exists, seven tooling suites boot a database without `routes`.

**Dependencies, taken stock of.** Twelve declared, and each earns its place or is called out:

| dependency | used by | verdict |
| - | - | - |
| `zod` | 38 files | keep — the schema layer, and the one validator in the tree |
| `@orb/contracts`, `@orb/kit` | 139, 84 | keep — the only workspace deps, and this package's law |
| `@ai-sdk/anthropic` | `anthropic-messages/model.ts` | keep — one SDK per wire is the isolation that makes a wire replaceable |
| `@ai-sdk/google` | `google/model.ts`, `google/embed.ts` | keep |
| `@ai-sdk/openai`, `@ai-sdk/openai-compatible` | `openai-compat/model.ts` | keep — two protocols, one wire |
| `@anthropic-ai/claude-agent-sdk` | 11 files | keep — the only wire that is a subprocess protocol rather than HTTP, and why `agent-sdk/` is its own backend |
| `@ai-sdk/provider` | 20 files | **essential and the cheapest dependency in the tree.** It is the abstraction every wire implements — `LanguageModelV4CallOptions`, the stream and result parts, `EmbeddingModelV4`, `ImageModelV4`, the error classes — and it ships almost no runtime. Nothing typechecks without it |
| `ai` | 2 files (`openai-compat/model.ts`, `think-tags.ts`) | **needed, thin.** `wrapLanguageModel` and `extractReasoningMiddleware` are the middleware seam the think-tag and reasoning handling rides on; dropping it means writing that wrapper ourselves. It is *also* the peer `@openrouter/ai-sdk-provider` wants, but it stands on our own use, so the peer argument is moot |
| `@huggingface/transformers` | **`local-light/model-cache.ts`, one dynamic import** | **needed — not droppable.** It is the `local-light` wire (D39, the keyless any-box tier): in-process transformers.js/ONNX behind a worker, the `jinaai/jina-clip-v2` embedder and the cross-encoder reranker that every install is seeded with, plus the boot warm-up and text windows. The import is dynamic on purpose, because it drags `onnxruntime-node`'s NAPI binding. The question is **where it lives, not whether**: this is a local deployment runtime, and `packages/local-light` would keep the wire client on the AI SDKs and zod alone |
| `@openrouter/ai-sdk-provider` | `openai-compat/model.ts` (`openRouterProvider`) | **the one genuinely droppable candidate.** Its whole job is `createOpenRouter({ baseURL, apiKey, headers })` with the referer and title headers (`model.ts:235-246`); the body shaping is already ours (`shapeOutboundBody`, dialect `openrouter`) and the wire is `openai-compat`. `createOpenAICompatible` takes the same base URL, key, headers and a `fetch`, so the parity check is narrow: the two OR headers, the fetch wrapper, and any OR-only routing field |

Neither candidate is a defect today; both are worth deciding once, during a rebuild, instead of inheriting them again. **The sweep also settles where the risk is not**: a lookup across the catalog (231 entries) finds no duplicate-purpose library — one date library, one validator, one HTTP client, one state store, one cache library — and the large dependency surfaces are **`server` (34 declared) and `ui` (32)**, not this package (12). A dependency census is worth running there, and the three things it must cover are the three knip cannot: a package pulled in by one file, a package declared for a reason that is not an import, and two packages that do the same job. `pnpm knip` already owns "declared but unused" — its composed config sets `includeEntryExports: true` for every workspace (`knip.ts:258`), and both `knip` and `knip:prod` run from that one config (`package.json:40-41`), so a manual sweep that repeats it is wasted. - **A claim to the contrary is wrong**: the inference workspace block omits `includeEntryExports`, but it inherits the composed `true`, so knip does read this package's door exports and there is nothing to fix there.

## Picking this up cold

- **State.** 4651 is merged (a row is a server with routes), `0046` has landed with its snapshot proved by a no-op generate, and `pnpm knip` is green again after a one-word fix to `providerRouteSchema`. **Lane A** landed 4662 (two unread fields removed), 4675 (the sampler account) and the **stop half** of 4661; **Lane B** landed 4691 (no frame swallowed) and 4692 (the vendor's refusal reason) with planted proofs; **Lane C** — the `@orb/inference-next` scaffold with every gate row, 4683 — is the only one outstanding. **Nothing is merged from any lane.** The board is the status; `pnpm doc overview --plan model-facts` is the work.
- **The one red gate.** `pnpm test:tools tests/tooling/doc/ops/check.int.test.ts` fails on this plan alone, for two reasons: a code-block pairing that hides `## Shape` from the parser, and 100 KB against the 48 KiB cap. **4698** owns both, and the split is a single pass, not incremental.
- **Next, in order.** Merge lane C, then B, then A, running each lane's own suites; run the barrier once; fix **4694** (a live turn reports `tokensIn` as an object) in place, because it is a P2 a user can see; finish **4661**'s tool half, which needs a warning sink in `roles/chat-request.ts`; then **4698**'s split.
- **The decisions that bind every later choice.** 10 (the record's shape and why a leaf is a key), 14 (cut over, never stage), 15 (built beside, and exactly what that does *not* isolate), 16 (a commit may be red, a push may not; the freeze on pushing stands), 18 (no frame may be swallowed).
- **The one test for a placement question.** Would a different model change this line? If not, it is not inference's.
- **The sibling files this plan will split into** (4698): this file keeps every decision and must stand alone; the siblings hold numbers — measurements, the SDK surface, the per-axis shapes — cited inline where a decision uses them.

## What v1 supports

**In:** chat with tools, per api; structured output; reasoning (mode, effort, budget); prompt cache (markers, automatic, request key); image generation; embeddings; rerank; the local-light deployment tier; the agent-SDK subscription wire; price with provenance; token counting with the mechanism named.

**Out, deliberately:** service tiers, video, speech, transcription, realtime and batch APIs; a router-upstream pin; direct Google resource caching; `n` and logprobs until a surface asks. Each is in Rejected or Status with its reason, so "does it do X" has an answer that is not "nobody looked".

## Decisions

Each decision names its reason, so a later author can overturn it knowingly.

1. **Two keys: model and route.** The same weights behave differently per protocol — OpenRouter's chat endpoint refuses a Sonnet 5.5 thinking-off request that its Messages endpoint accepts (`capability/sources/measured/openrouter.ts:77`), and its catalog advertises sampler knobs the upstream strips (`capability/sources/advertised/openrouter.ts:8`). A fact is either model-intrinsic or route-scoped; conflating them leaks in both directions.
2. **A router's upstream is not a key.** We never dial it, it changes per request, and a provider-by-upstream table would be a second catalog with no verification. Labelled on the fact; a pin is a per-request fact. **No connection exposes one, and this plan adds none**: forcing an upstream is the router's own configuration, and a stored pin would be a record that lies the moment the router re-routes. If a surface ever needs one it is a request field, never a column.
3. **The connection offers its server's route entries and resolves exactly one `(wire, api, model)` per request; it stores no chosen route.** One vLLM server speaking chat, responses and an Anthropic format would otherwise need two rows, two connections and the same key entered twice. Bindings rely on one resolved tuple. The pin is the existing `connection.api` override; a router-upstream pin, if it ever exists, is a request field.
4. **The row holds the server-level features; each route entry holds its wire, dialect and api features.** `detectServer`, `modelInfoApi`, `sleep`, `tokenizeApi`, `rerankPath` describe the server and set the catalog mirror key. `prefill`, `betaChatPath`, `responsesReasoningStream`, `reasoningKeys`, `thinkingOff`, `samplerKeys`, `pricing` describe how one wire spells a request.
5. **Detection states facts, never routes.** The route list and task ceiling come from the registered row; no probe knows a server's protocols, and a resolve-time guess once refused a saved connection.
6. **The cross-route stage is generation-only and whitelisted.** Embedding capability is hashed into the persisted generation id, so a copied value or an estimation mark would move a live vector space; rerank owns no generation; `dtype` and `onnx` are deployment data. Generation may copy `contextTrained` (never the synthesized or served window), the maximum input, an output cap only from a model-level source (never a router's `top_provider`), and modalities only onto a row that is not `auth: endpoint` — a deployment's vision projector is that deployment's fact.
7. **A user's model change may move a space; nothing else may.** `EmbedSpaceChangePreview` and `reindexNeedsConfirm` warn and name what re-indexes. The one exception already happened: 4655 (landed) stopped hashing estimation marks, so stored ids were minted under the old hash and re-derive once at boot with no legacy path (4659, that change's notice, live now). After it, no copied value, mark or cold mirror may move the hash, and the canonical model key never enters `connectionFingerprint`, `embedSpaceOf` or the space tag.
8. **One source, below `curated`.** The persisted `catalog:openrouter` snapshot is the only source; no ranking inside the stage because there is one. A vendor cite outranks a router's statement; the stage stands in only where both the route and the curated patterns are silent.
9. **Planner at the top, sender below.** `structured/` is the exemplar: pure, one request or every reason, backends spell nothing. A backend that spells a shape is the defect; so is a per-provider operation. Only axes with a send-side spelling get a planner — limits and price are data, token counting is a planner because the mechanism is the route's (4686).
10. **The record is the source; the value shape is a projection, and a leaf is a KEY, never a string.** Nowhere is a leaf named by a dotted path — the general law is `docs/law/Spine-TypeScript-and-Patterns.md`'s type law 8, and this is its first application. The record mirrors the capability's nesting with a fact at each leaf, so the projection is a recursive mapped type and nothing has to be named. Its exact shape is in "The record's exact shape"; the short version is that the recursion uses the **stop-set the patch's merge already declares** (`capability/override.ts:54-63`, `NESTED_GENERATION_KEYS` in `synthesize.ts:78`) rather than a new one, absence is a union outcome, and a `.test-d.ts` proves the round trip both ways. Three riders:
    - **the statable-leaf whitelist is the patch schema.** `capabilityOverrideSchema` is `.partial()` and `.strip()` for generation, `declaredCapabilitySchema` the narrower `.omit({…}).strict()` form (`override.ts:52-111`). A `Pick`, a tuple or a second list would be a rival to it. (Note the patch is a **strip** document, so "it refuses an undeclared leaf" is true for `declared` and false for a generation override; do not write a test that assumes otherwise.)
    - **a fact carries every attempt.** The eleven resolver stages (`capability/explain.ts:28-40`) are not the six evidence tiers: `endpoint-posture`, `server-tool-choice`, `trained-window`, `served-window` and `route` are not on the ladder. The client reads both the winner and the catalog-miss note off the attempts (`client/src/features/credentials/lib/connection-explain-model.ts:49,147-151`); collapsing an attempt to a tier would drop five sources and the miss silently.
    - **a type can be believable and still wrong, so two tests are the enforcement**: a runtime walk that enumerates leaves from the zod schemas and asserts the record supplies exactly those; and a type test that asserts `Values<Facts<G>>` and `G` are mutually assignable.
      The **ten** mark leaves die with the record — `maxTokensEstimated`, `maxTokensDeclared`, `windowEstimated`, `windowDeclared`, `inputDerived`, `modalitiesEstimated` and `turnsEstimated` in generation, `windowEstimated` and `dimsEstimated` in embedding, `windowEstimated` in rerank. The five post-fold passes go the same way: `withInputLimit`, `withDeclaredLimits`, `withTurnsProvenance`, `withDeclaredNoTools` and the family floor were each a derived fact the fold could not keep.
11. **Discovery writes facts, never routes, and never invents a limit.** Per-row decode, a persisted snapshot, no fabricated cap. The comparison found two invented answers for a missing limit elsewhere (a large default for a config-declared model, and zero read as infinity), and our own advertised tier invented an output cap (4642); all three are one defect.
12. **Price is route-owned.** A router's rate on a direct turn is another vendor's bill, and the route price shape is `tokenPricingSchema` inside `features` (`contracts/src/inference/usage.ts:46`, `features.ts:324`). Context tiers are a property of that route price: several vendors charge more for the whole request once a prompt passes a threshold. Whether any route we ship tiers is an open check (4638) — the code is flat everywhere — and the same schema is the stored parser for `message_variants.cost_details.pricing` and the client's editable price leaves, so a tier is a stored-parser and client-surface change.
13. **The leaf set is fixed before the record maps it, with one stated exemption.** Any shape that adds, removes or reshapes a leaf lands before 4667 — 4660, 4661, 4662, 4663, 4675, 4682 and 4686 are that work, and five of them are things this plan found half-built. The exemption is the record's own ten marks: they die *with* the record, because a tier replaces them and the limit-source accessors cannot answer without it.
14. **Cut over; never stage.** The work order is sequencing, not permission to leave anything half-built: no compatibility layer, no `@deprecated` alias, no second reader of one fact, no flag that flips a shape, no `TODO` standing in for the second half. **A wide mechanical edit is a codemod, not an alias** — `tooling/src/codemods/<name>/` with fixtures, run through `pnpm codemod`; `move-module-files` for a planned move, `rewrite-import-specifiers` for an exact map. Data outside the repo is converted where it enters and the converted shape is the only one stored or read after that. The procedure is `.claude/skills/codemod/SKILL.md`, and four of its rules bind: **assert mode** (a rewrite that widens a type compiles everywhere, so prove `[New] extends [Old]` per site), **the census is the proof** (count before, count after, state a skip reason), **close the loop at zero** (land a lint rule so a removed shape cannot return), and **hand-edit where files differ in judgment, not shape**. A stage is finished when nothing in its diff exists to be deleted later.
15. **Build beside, swap whole.** In place, this spans dozens of sessions and leaves a half-built package in the live path. The new package is built whole, consumes the same contracts, and has no production consumer until the swap; parity is measured by a harness; the swap is one commit and deletes the old package in it. **The exemption from decision 14 is stated, because it exists**: the second package's gate rows and the parity harness exist only for the build and are repointed or deleted at the swap — the swap is what discharges them, and a stage after the swap that still needs them means the swap was incomplete. **What the isolation does not cover**: a contracts change that reshapes a leaf or widens a union breaks the live package the moment it lands, because the old package reads that same contract. So the ported package projects **today's** `Capability`, marks included, until the swap, and every change that crosses the door or the contract lands with the swap (the work order says which). The honest claim is narrower than "isolated": **the package's internals are isolated; its contract is not.**

16. **Nobody uses this yet.** There are no users during the build and nothing ships half-baked: the app is built and pushed once it is ready. Three consequences. **A red tree between commits is allowed; a red tree at push is not** — so a stage is measured by what it leaves at a push boundary, not by whether every intermediate commit typechecks. **Throwaway work is worse than a red window** — fixing the old package's readers so it keeps compiling against a reshaped contract is work that exists only to be deleted, which decision 14 already forbids — **but a user-visible bug is not a tidy-up**: a P2 a user can see lands in place, in the package that serves it, so the tree is correct at the push boundary and not merely after the swap. **The freeze is on pushing, not on fixing**: nothing is pushed until the buddy work and this plan are complete, and that has not changed. And **stored dev rows are not a compatibility obligation** — a reshape may convert them in the swap's migration or discard them, and the migration is still written and run because CI boots the schema from the migrations. What does not change: no user-visible surface may ship wrong, and nothing is pushed until the buddy work and this plan are complete.

17. **One provider SDK for OpenRouter, not two.** OpenRouter runs on the `openai-compat` wire with `dialect: "openrouter"` (`builtin-providers.ts:23-26`); the body shaping is already ours (`shapeOutboundBody`) and `createOpenRouter` is called only to attach two headers and a base URL (`openai-compat/model.ts:235-246`). So `@openrouter/ai-sdk-provider` is dropped **when parity holds**, and parity is a narrow, testable claim: the referer and title headers, the fetch wrapper, and any OR-only routing field. `ai` stays regardless, because `wrapLanguageModel` and `extractReasoningMiddleware` are our middleware seam — dropping the provider SDK does not drop its peer. The port keeps it until the parity case passes, then removes the package and its manifest line in the same commit.

18. **No frame may be swallowed.** The SDK's stream union is not exhaustive over what vendors send, and the repository has already paid for this once: DeepSeek streams `response.reasoning_text.delta/done`, content-index-addressed, which `@ai-sdk/openai`'s catch-all turns into `unknown_chunk` and ignores, so the reasoning text vanishes with no error and no deltas. `backends/openai-compat/responses-dialect.ts` handles that one spelling and its header records the trap, but nothing general stops the next one. The rule is general: **a wire that receives a frame it cannot model maps it or fails naming the frame and the route, never drops it**, and the stream fold refuses a frame whose channel it recognises but whose terminal it never sees — the tool-input triple guard (`backends/v4/stream.ts:515-530` before 4691 landed) is the same rule for a different shape. A new vendor spelling is a table row; an unmodelled one is a named error. Silence is the defect.

## Shape

The layers, and what each is allowed to know: a server row states the routes it speaks, a route key names one endpoint, a fact per leaf carries its own attempts, the projection is what every consumer reads, a planner per axis answers "can this route carry it", the selector asks the planners, and the backend sends a plan it did not invent.

```

SERVER      provider row: baseUrl · auth · catalog · ONE key
serverFeatures: detectServer · modelInfoApi · sleep · tokenizeApi · rerankPath
route entries: \[{ wire, dialect, apis, serves?, apiFeatures }]
│
ROUTE KEY   (provider, wire, api, nativeChat, samplerEnvelope) — what the endpoint DOES
│
FACTS       per leaf, per kind: { value, attempts }
each attempt { source, value, outcome, won } — the resolver's own stages,
not the evidence ladder; one entry per leaf, never a nested patch and
never a separate \*Estimated boolean
│
RESOLVED    valuesOf(facts) — the value shape every consumer reads — plus every attempt
│
PLANNERS    one per axis with a send-side spelling: candidate spellings, or every named reason
│
SELECTOR    compose per route entry; the first route in provider order that yields a plan;
pin overrides; a refusal names the collision
│
BACKEND     sends the plan; spells nothing of its own

```
```

## The record's exact shape

The sketch that looks obvious does not compile into what decision 10 promises. It was probed against the repo's own `tsc` settings rather than reasoned about, and three of its claims were wrong: **depth followed optionality rather than the merge** (optional objects collapsed to one `Fact<X | undefined>` while required ones recursed, the reverse of what the merge does for each); **a required leaf could be `absent`**, and `tools` had a second absence spelling (`{outcome: "stated", value: undefined}`); and **the stop-set was claimed to be one thing and is three** (`override.ts:54-63` keeps `tools` whole, `synthesize.ts:78` merges it one level, `synthesize.ts:113-119` merges `structuredLimits` per field), living in the package being replaced so "read it" meant "copy it".

Granularity is **semantics, not shape**, so it cannot be derived from the type. It is declared once in contracts, and the fold, the record, the explainer and the client's editor rows all read it:

```ts
// contracts/src/inference/capability/granularity.ts — the one declaration; replaces NESTED_GENERATION_KEYS
// Keys are TUPLES typed against the block, never dotted strings: law 8 applies to this table too.
export const LEAF_GRANULARITY = [
  { block: "generation", keys: ["tools"], mode: "fieldMerged" },
  { block: "generation", keys: ["output", "maxTokens"], mode: "atomic" },
  { block: "generation", keys: ["output", "structuredLimits"], mode: "fieldMerged" },
  { block: "generation", keys: ["context", "settable"], mode: "atomic" },
  { block: "generation", keys: ["input"], mode: "perMember" },
  { block: "generation", keys: ["output", "modalities"], mode: "perMember" },
  { block: "generation", keys: ["turns"], mode: "perCell" },
] as const satisfies readonly GranularityRow[];
```

`sampling` is in none of the lists: it is one fact because a stated set replaces whole, the rule the fold already applies. Contracts sits below both packages, so the old fold and the new record read the same declaration — which is the only way the two cannot disagree about what a leaf is.

```ts
type Fact<V> =
  | { readonly outcome: "stated"; readonly value: Exclude<V, undefined>; readonly attempts: readonly Attempt[] }
  | { readonly outcome: "absent"; readonly attempts: readonly Attempt[] };

// One BLOCK, not the Capability union: `kind` stays a literal outside the record or narrowing breaks.
// Bracketed conditionals so they stop distributing (`boolean` would become Fact<true> | Fact<false>);
// `[number]` so an array is one fact the projection can rebuild.
// A REQUIRED leaf is always `stated`; an OPTIONAL leaf may be `absent`.
type Facts<B> = [B] extends [readonly unknown[]] ? Fact<B[number]>
  : [B] extends [object] ? { [K in keyof B]-?: undefined extends B[K] ? Facts<NonNullable<B[K]>> | Absent : Facts<B[K]> }
  : Fact<B>;

// The projection, defined rather than implied: a stated fact contributes its value, an absent one contributes nothing.
type Values<B> = { [K in keyof B as B[K] extends Absent ? never : K]: B[K] extends Fact<infer V> ? V : Values<B[K]> };
```

**Spiked against the real type, and it does not round-trip as written.** Compiled against `GenerationCapability` with the repo's flags (`strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`), the generic pair above fails **in both directions**, and the errors name the cause: `Values<Facts<G>>` loses the source's **optionality**, so `RT` is not assignable to `G` and `G` is not assignable to `RT`. Three attempts, three different failures — the plain form makes every key required; an intersection of a required half and an optional half passes one direction and fails the other; and flattening the intersection to recover the modifiers drops them again, because a homomorphic mapped type over an intersection does not preserve per-member optionality.

**The declared retreat, and it is not a per-leaf switch.** Write **one small projection per block** — a mapped type per block naming its optional keys, roughly seven for generation and one each for embedding and rerank — and prove each with its `.test-d.ts`. Ten short types instead of one clever one, no branch at runtime, and the same guarantee: a new leaf still fails `tsc` until the projection names it. The record's semantics stand unchanged; only its derivation changes, and the spike is why we know that now instead of at stage 5. The spike lives at `/tmp/opencode/facts-spike/` and is not committed: it exists to have answered the question, not to become code.

Five things that are not obvious and are the difference between this and a broken record:

1. **The conditional is bracketed and the array clause carries `[number]`.** Unbracketed, `boolean` distributes into `Fact<true> | Fact<false>`; without `[number]`, an array becomes one fact the projection cannot rebuild member by member.
2. **`kind` is never a fact**, and the mapping is per block: `capability.kind === "generation"` still narrows.
3. **Granularity comes from `LEAF_GRANULARITY`** — not from the shape, and not from a local copy. Atomic means one fact; field-merged means one fact whose value merges per field; per-cell means each cell is a fact, which is what preserves per-member provenance for `turns` and `input`. That provenance is not cosmetic: `turnsEstimated` changes behaviour at `reads.ts:189`, and `modalitiesEstimated` drives a client row.
4. **`Exclude<V, undefined>` on the stated outcome removes the second absence spelling**, and `undefined extends B[K]` decides which a leaf gets — from the schema's optionality, not from a merge rule.
5. **The wire needs its own schema, derived.** `valuesOf` crosses as `capabilitySchema` through the strict `resolvedConnectionViewSchema` output parser (`contracts/src/inference/resolved.ts:38-47`); per-leaf sources need a `factsSchema` built from `capabilitySchema` by mapping each leaf through `LEAF_GRANULARITY` to `Fact`. That is why the client read lands with the explainer, not with the record's first commit.

**What enforces it, because assignability alone cannot catch the depth error:** a `.test-d.ts` asserting mutual assignability of `Values<Facts<G>>` and `G` for every generation block, **plus one assertion per granularity class** — `sampling` is one fact, `tools` is one field-merging fact, `turns` is per cell, `input` is per member — plus the runtime walk that enumerates the zod leaves and asserts the record's keys match. A wrong recursion round-trips perfectly, which makes the per-class assertions the decisive half.

One correction to the earlier draft's rider: `declaredCapabilitySchema` **strips** unknown keys for generation, because it is `.partial()` + `.strip()`; only embedding and rerank carry `.strict()`. "The patch refuses an undeclared leaf" is true for those two blocks and false for generation.

## Rigor: what every axis gets

The same four things, or a stated reason it does not need them: **capability shape · planner or builder · request spelling · reply normalisation.** The gap in the old package is that the discipline only reached the axes that already had a planner.

| axis | capability | planner | request | reply | state |
| - | - | - | - | - | - |
| sampling | ranges + 33 `SamplerKnob` spellings | knob stage in the funnel | `backends/wire` | — | 4675: 8 stated against 33 |
| tools | block + `SENDS_TOOLS` | the structured planner covers **structured** turns; an ordinary tool turn sets `toolChoice` directly (`roles/chat-request.ts:57`) | per api | normaliser | 4672: the api choice. The rule that reasoning forbids a forced tool choice is spelled in a backend (`anthropic-messages/chat.ts:135-139`) and belongs in the planner |
| two axes at once | — | **nobody** | — | — | 4669 must own it: `requiresReasoningOff` is the only link between the tools and reasoning axes today, and "what happens when a turn needs tools *and* a schema *and* a reasoning level" has no home |
| token count | `features.tokenizeApi`, declared **server-level** though it is the route's | **none — a backend owns it** (`openai-compat/tokens.ts:114` `passageCounterFor`, reached from the history fit at `chat/engine/pipeline.ts:912`) | the route's `/tokenize` | — | 4686, rescoped: the counter exists, it is in the wrong place and keyed at the wrong level |
| image generation | **five leaves exist** (`generation.ts:432-439`) plus `features.images` | **none** | `openai-compat/images.ts` spells it | the backend's own schemas | 4682 is a **reshape**: the leaves move out of the chat generation block, so it touches `declared`, the client and `images.ts` |
| structured | one boolean | **yes, the exemplar** | per api | **yes** | 4660: boolean vs shapes |
| reasoning | modes, effort, budget | **no** | `applied-effort` read-back + funnel policy | partial | 4669 |
| turns | prefill, roles, system | **no** | history builders | — | 4669 |
| cache | `CachePolicy` | **yes** (`explicitCachePlan`) | marker placement | — | Google resource decided against |
| failure | `PROVIDER_ERROR_KINDS` (thirteen, closed) and `WARNING_CODE` with per-code payloads | — | — | the tRPC mapping and the client's refusal copy | the vocabulary is typed and already crosses into the app; the plan owed it a row until now |
| limits | window, maxInput, maxTokens | data | — | — | the record |
| modalities | `input`, `output.modalities` | data | — | — | 4662: two unread fields |
| embedding / rerank | own shapes | data | per wire | per wire | 4666, 4676 |
| agent-sdk | inherits | — | its own limits | — | 4653 |
| video / speech / transcription | not built | — | — | — | deliberate (Rejected) |

**Errors, warnings and logs are one vocabulary, and the plan owed it a row.** A provider's prose never reaches a user; the **kind** does. `PROVIDER_ERROR_KINDS` is a closed tuple of thirteen (`contract/errors.ts:24`), and it already crosses into the app — `transport/trpc/error-mapping.ts`, `subscriptions.ts`, the credential `maybe-revoke-on-auth-failed` path, the buddy loop. A warning is the same idea one notch quieter: `WARNING_CODE` is a closed enum whose detailed members carry their own payload (`inference/warnings.ts:92,135,143-146`), so a dropped sampler knob names the knob, the partial value and the cause. Three rules follow, and they are what make "name the refusal" true rather than aspirational:

- **An error refuses and names its kind.** The kind is the code the client maps to copy, the retry decides on, and the credential guard acts on. The status map and the 403 moderation-versus-credential discriminator (`error-classify.ts:68-97,244-290`) turn a vendor's response into a kind, and a kind is never derived from a string a user will see.
- **A warning means the request went.** It states the deviation with its payload — the knob, the key, the field — and never reads as a refusal.
- **A log carries the kind, the route key and the turn id.** The provider's own words go to the capture (4693), scrubbed by value, never into the user's sentence. The one deliberate exception is context overflow, where a 400's only signal is prose: that parse is a named exception in `error-classify.ts:107-152`, not a pattern to copy.

**The structure has one place to watch.** `resolve/` is twelve files after the fold and carries a single verb — "what does this task resolve to" — which is fine. The rule to write now is the trigger: **an area that grows a second verb splits**, because `funnel/` at six files with no direction is exactly what this rebuild is undoing. `plan/` is exempt by construction (one verb per file, no shared state), and `backends/` is exempt by wire.

**Sampling, drawn.** The upper API is one set; every provider is a spelling under it.

```
 generation.sampling  { temperature, topP, topK, frequencyPenalty,
                        presencePenalty, repetition, minP, seed }     ← stated set, ranges
        │
        ├── features.samplerKeys   { bannedStrings: "bad_words", … }      33 typed knobs
        ├── features.envelope      a nested bag a server wants
        ├── features.order         the order a wire emits
        ├── aliases                two names for one knob
        └── exclusive              a pair that cannot be sent together (typed)
```

A catalog that lists a knob is a **name**, not a range; ranges live in the upper API, and a measured statement outranks the list when a route strips a knob upstream.

**Structured, drawn.** One planner, one reply normaliser, provider differences as wire tables.

```
 structured plan  caller states schemas or tools + choice
        │
        ├── native carrier      response_format · output_config.format · responseJsonSchema · outputFormat
        ├── tool carrier        a forced structured tool where no native carrier compiles
        ├── wire tables         NATIVE_CARRIER · COMPILED_CARRIER · SENDS_TOOLS   (Record<Wire, …>)
        └── route data          structuredMode · strictJson · structuredLimits · tool choice · the api
```

The tables answer one question and no more: **does this wire have a native carrier at all.** They cannot say which carriage *this api* uses — that is `response_format` on chat against `text.format` on responses, both inside `openai-compat`. Today the backend is what tells them apart, which is the defect decision 9 bans. The planner chooses from the route's `structuredMode` and its api; the backend emits.

**Caching, drawn.** Some routes cache a prefix automatically, some need a marker at a chosen position, some a request key.

```
 CachePolicy   action: none | markers | automatic-request
               format: cache-control | openai-breakpoint
               ttl: 5m | 1h · retention: in_memory | 24h · depth: 1..20 · breakpoint budget
        │
        ├── anthropic    cache_control on the last blocks, system prompt first; a few
        │                breakpoints; lookback ~20 blocks; 5m/1h; writes priced higher
        ├── openai       automatic prefix cache plus an optional request key
        ├── google       implicit cache only; an explicit cachedContents resource is
        │                decided against (`curated/google.ts:18`), so no policy member names it
        ├── deepseek     automatic disk cache, no markers
        ├── vllm/llama   automatic prefix cache, no markers
        └── openrouter   forwards a content-part marker to Anthropic only, drops a
                         message-level one; an unknown ttl answers 200 and drops the block
```

The user chooses the policy, never a wire position. Response caching (replaying a stored answer) is a different axis with its own control.

**Effort is per request; nothing is frozen.** Another implementation freezes a conversation's top-level effort so a mid-conversation effort change cannot move the cache prefix. We do not, because the premise does not hold for the routes we ship: the prefix caches we use are keyed on prompt content — OpenAI's automatic cache, DeepSeek's disk cache, vLLM's prefix cache, Anthropic's content breakpoints — and effort is a request parameter that never enters the prompt. Freezing would also make the product lie: the user asked for the new effort and would get the old one with nothing to say so. What *can* move a prefix is the **reasoning replay**, whether prior turns' reasoning rides back in, and that is already a per-route fact (`generation.reasoning.replay`) belonging to the planner (4669). If a shipped route is later measured to include effort in its cache key, `features.effort` gains that fact and the planner defers the change to the next turn boundary — a planning decision and still not stored state.

**The one rule.** The generic is a default; the specific is a statement. A fact moves up to the model only when it is the same on every route — a nested block merges one level, a whole-set leaf such as `sampling` replaces whole. Sampling, tools, structured, reasoning, turns, cache and price are the route's.

## What a planner is, and what we have today

A planner is **pure**, takes the resolved connection, and returns **the one request this route can carry or every named reason it cannot**. It reads only the folded capability and features, puts every wire difference in a `Record<Wire, …>` so a new wire fails `tsc`, and the backend **emits the plan and spells nothing**. The inventory is smaller than the plan's prose implies, and worth stating exactly:

| what | today | becomes |
| - | - | - |
| `planStructuredFor` / `requireStructuredPlan` (`structured/plan.ts:301,319`) | a real planner, with the reply normaliser beside it | `plan/structured.ts`, behaviour unchanged |
| `explicitCachePlan` / `automaticCachePlan` (`backends/wire/cache-control.ts:21,26`) | a real planner living in a **backend** directory | `plan/cache.ts` |
| `createImageNormalizer` (`backends/wire/image-normalize.ts:25`) | a real normaliser, half of the media axis | `plan/media.ts`, joined by the request and reply sides |
| `effectiveKnobReadings` (`funnel/effective-knobs.ts:153`) | a knob **stage**, refuses nothing | stays a stage; the planner above it decides |
| `effortWordOf` (`backends/wire/applied-effort.ts:16`) | a **read-back** — it reads a plan off a request | stays a read-back; it is how we prove a backend emitted what the planner chose |
| **tools** | `toolChoice` set directly (`roles/chat-request.ts:57`); the reasoning-forbids-forced-choice rule spelled in `anthropic-messages/chat.ts:135-139` | `plan/tools.ts` |
| **reasoning** | policy in `funnel/resolve-chat.ts`, spellings split across backends | `plan/reasoning.ts` |
| **turns** | prefill and beta path spelled in the history builders | `plan/turns.ts` |
| **sampling** | knob order and envelope spelled per wire | `plan/sampling.ts` |
| **image generation** | `openai-compat/images.ts` spells the request and owns the reply schemas | `plan/media.ts` |
| **token counting** | `passageCounterFor` inside a backend (`openai-compat/tokens.ts:114`) | `plan/tokens.ts` |
| **combining the axes** | **nobody** | `plan/compose.ts` — see below |

So **three real planners exist, seven more are named, one knob stage and one read-back stay as they are, and one is genuinely new work.**

**`plan/compose.ts` is the new piece, and without it "one planner per axis" is a fiction.** A turn can need tools *and* a schema *and* a reasoning level at once, and each planner reasons as if it were alone. Today the only cross-axis link is `requiresReasoningOff`, and it lives in a backend. **Order-independence is the requirement, because a fixed order is a policy nobody can read**: if reasoning runs first, its answer is something tools can only override, and the outcome is decided by who ran first rather than by a ruling.

So the contract is **candidates, not decisions**, and compose chooses:

1. **Each planner returns its candidate spellings**, each tagged as what the ask demanded or a fallback — reasoning `[high, medium, low, none]`, tools `[forced choice, auto]`, structured `[native schema, tool carrier]`. A spelling the route cannot carry is a named refusal, the same rule as today.
2. **Compose enumerates the combinations.** Seven axes at one to four options each is a small product; brute force is cheap and fully deterministic, so there is no solver and no ordering rule.
3. **The conflict table filters illegal combinations**, each row naming the axes it covers — "forced tool choice × effort: none on chat-completions" — as data, so a new wire or axis fails `tsc`.
4. **Pick the best survivor**: every hard requirement holds, then the soft preferences maximise one fixed priority list, ties breaking deterministically by option order.
5. **Nothing surviving is a refusal naming the collision** — "structured × prefill: this route cannot do both" — not one generic sentence.
6. **The selector is the same loop one level up.** Compose runs per route entry and the first route in provider order that yields a plan wins, so route choice and axis choice are one search over route × axes and the selector is not a second decision procedure.

Two things fall out for free: **every fallback becomes a visible warning with a payload**, because the chosen combination diffs against the requested one ("reasoning high → low: a forced tool choice required it") — the witness rule applied to the axis layer; and **property 4 becomes trivially checkable** by enumerating the product instead of sampling a space whose edges nobody can see.

**Not built:** a generic multiplexer, a planner registry or a constraint solver. A runtime registry would also kill the "new axis fails `tsc`" property, so axes stay a closed `as const` tuple with a `Record` of planners.

**Typing and testability are build rules, not style.** The compiler is supposed to carry the bookkeeping, and this package is where that either holds or rots.

- **A key is branded or structured; a string is neither.** `ModelId` is already branded (`modelIdSchema`), so the model key **returns a `ModelId`** and never a `string`. The route key is a **structured record of branded members** — `ProviderId`, `Wire`, `ChatApi`, `NativeChatApi`, `SamplerEnvelope` — not a concatenated string, so there is nothing to parse and nothing to mis-split. Every leaf is addressed by a **key tuple typed against its block** (law 8), including inside `LEAF_GRANULARITY`. No `as` at a boundary and no suppression: `orb/no-raw-id` and `orb/no-unsafe-cast` already enforce the first, and the port adds neither a hatch nor a `HOMES` entry.
- **The seam carries what a test must control.** `deps.ts` injects `fetch`, `now`, `ids` and the stream source, so a real wire runs against a **scripted reply plan** with no network and no clock. That is what the kit is built for: `finiteReplies` (`@orb/testkit/iso`) refuses past the end, **refuses a plan with replies left**, and rethrows its refusal at disposal — so a case cannot pass by making a request that never happened, and a spare reply cannot claim a request that did not. The three gates that forbid the alternatives — `CLOCK_SYNTAX` for a clock read, `sole-env-reader` for env, `no-raw-egress` for a bare fetch — are in the scaffold's list and are green at zero.
- **A change should be one edit.** Every wire difference is a table row, every axis is one file in `plan/`, every leaf is one entry in the record, and a new capability leaf fails `tsc` until the record, the projection test and the client row agree. If a change needs two files in two areas, one of them is in the wrong place.

## Where a lane will shortcut, and the bar that stops it

A lane optimises for "done". Every bar below is written so the cheap reading fails a check rather than a review.

| the cheap reading | the bar that catches it |
| - | - |
| "it compiles, so it's complete" | each stage names its own artefact — a passing case, a count, a diff — and that artefact is the completion claim |
| a gate row added, nothing proving it applies | **negative control**: remove the row, watch the gate stop seeing the package, put it back. That is the acceptance for 4683 |
| a parity harness that compares shapes | compare **captured wire bodies and resolved values** over a **declared matrix**, driven by the conformance fixtures that already exist; every difference is fixed or listed with a reason |
| a property that cannot fail | every property fails on a **planted break** before it lands, and no surface is covered only by a property |
| one-way assignability for the record | mutual assignability **plus** one assertion per granularity class **plus** the runtime leaf walk |
| a rule "on" with a baseline | the rule is on and the count is zero in the same commit; a baseline is a refusal, not a number |
| `@deprecated`, `TODO`, or an alias "for now" | the stage's done includes the search: `@deprecated`, `TODO`, `FIXME`, `as ` where a cast would be, and a second reader of the same fact — all empty |
| patching the old package to keep it green | the freeze covers **tidy-ups**: no commit after stage 0 restructures `packages/inference/` for its own sake. A **user-visible P2** may still land there (4694, 4688, 4691, 4692), and so may a change whose readers are only the package being deleted — because the alternative is a release freeze on bugs a user can see. Every such landing states which exemption it is using |
| a feature sneaking into the port | the port's **contracts diff is empty**; a shape change there belongs to another stage |
| a string route key "for simplicity" | the key is branded or structured; a concatenated string fails a named case |
| logging a deviation and continuing | a deviation is a **warning with a payload** or a refusal; a silent log is a defect |
| a case dropped wherever it fits | mirror path, correct suffix, and the presence rule per module — all three, not any one |

## Parity is a regression net, not an oracle

A harness that compares old against new proves we **lost nothing**. It proves nothing about whether the old one was right, and it will happily certify a bug twice. Three columns, not two:

| column | where it comes from | what it settles |
| - | - | - |
| **old** | the package being replaced | the behaviour we are leaving |
| **new** | the rebuilt package | the behaviour we are adopting |
| **expected** | a primary source — the vendor's documented field, the SDK's own type or behaviour, or a live observation recorded with its date | what the route *should* say |

Where an `expected` value exists, it wins: both implementations are asserted against it. Where no primary source exists, the case says **"parity only, unverified"** rather than inventing an expectation — a made-up oracle is worse than none, because it launders a guess into a certified fact.

**The divergence register is the deliverable, and it is how we find what we got wrong without knowing.** Every defect this plan already suspects becomes a fixture whose *expected* value is the correct one, and the case asserts that **old differs and new matches**:

| fixture | what the old one does | the item |
| - | - | - |
| a `json_object`-only route asked for a schema | refuses, because `output.structured` is one boolean | 4660 |
| an image request with an aspect ratio and a seed | sends `undefined` for both | 4663 |
| a tool carrying input examples on a compatible wire | drops them with no warning | 4688 |
| a Google generation the vendor blocked | returns an empty answer with no reason | 4692 |
| an unmodelled SSE frame on any route but the DeepSeek dialect | vanishes silently | 4691 |
| the OpenAI row's chat route setting a cache key | cannot — the compatible factory does not type it | 4689 |
| a route that states 8 of the 33 sampler knobs | the other 25 have a wire name and no statement | 4675 |

If parity **passes** on any of those, the rebuild inherited the bug and the case is wrong — that is the check that stops a faithful copy of a mistake from being certified as complete. In the other direction, a new-versus-old difference with no register entry and no badge is a defect in the new package until proved otherwise.

## Work order

The order below is the one the code allows, and it is not the obvious one. Three facts force it: **a push may not be red, but a commit may** (decision 16), so a stage is judged by its push boundary rather than by every intermediate tree; **a contracts change that reshapes a leaf or widens a union breaks whichever package reads it immediately** (widening `EVIDENCE_TIERS` makes the old `Record<FoldTier, …>` stop compiling; reshaping `output.structured` breaks four of its readers), so such a change lands with the swap and the old package is red until it is deleted; and **the build-beside isolates the package, not the contract**.

0. **The leaf-set fixes, in place, on the live package** (4660, 4661, 4662, 4663, 4675, the capability half of 4682, 4686). They are live defects, and fixing them first means the port carries **one definition** rather than a ported one that is then reshaped. Each carries its readers and the stored-shape conversion the schema needs — 4660 above all, because the client writes `structured: true` into `declared` and `declaredCapabilitySchema` derives from the same block. That conversion is correctness, not a compatibility promise: there are no users to keep working, but the schema still has to parse what the client writes, and 4648's `stored.ts` conversion is the precedent.
   0b. **`0046`** (4673) — generated on main from the merged schema and reconciled against the body 4651 executed, with the rehash and the install/activation conversion its `done` names. Main is red until it exists.
   0c. **The route that carries tools** (4672, then one line of `selectRoute`) — in place, on the live package. The row declares `responses` and the cells state tools there; the `auto` branch then filters its candidates through `requirementMet` before taking the first route serving the kind, which is the predicate that already exists used one step earlier, not a second decision procedure. That is enough for the buddy to work on a 6.2 model. **4641 does not land here**: the real selector is compose run per route entry, compose does not exist until stage 7, and a selector written twice is the thing decision 14 bans — 4641 replaces this branch later, with the same predicate plus the planners. Nothing about this stage changes when we push: the product is correct at the push boundary, and the freeze on pushing is untouched.
1. **The scaffold, gates before files** (4683) — one commit adds the second package to **every** rule that names packages by hand, at the strictest setting and with **no exemption inherited from the old package**, while the tree is still empty. This absorbs 4681 (every area classified and the classification tested) and sets 4680's side-gen scope for the new package rather than fixing it later in the old one. Knip needs no special row: its composed config already reads every workspace's entry exports (`knip.ts:258`). The lint lists are named: `AUTHORED_SRC`, `PRINCIPAL_SCOPE`, the egress trio, the syntax blocks, the single-replica/module-state/detached-work trio, `wire-json-parsed-at-consumer`, `scrubber-home`, `no-blind-catch`, `trpc-output-declared-keys`; the cake row, `PACKAGE_DIRECTION`, `GROUPING_DIRS`, `SUBPATH_MODULES`, `PACKAGE_DOORS`, the tier block, `providers-public-surface-only`, `infra-strategy-isolation`, the credential firewall, `MODULE_LOADER_RESOLVERS` and both test-mirror rows; knip with entry exports, the tsconfig programs, and the biome naming entries. Manifest: contracts and kit only.
2. **Parity first** (4684) — the harness before the port, so every area is compared as it lands rather than after everything has moved.
3. **The port, one leg per area** — backends wire by wire (`agent-sdk`, the six loose root modules into it, `anthropic-messages`, `google`, `openai-compat`, `http`, `local-light`, `v4`, `wire`), then `catalog`, `capability`, `roles`, `resolve` with `funnel` folded in, `structured` becoming `plan`, `registry` becoming `backends/dispatch.ts`. **No new features in this stage.** This is the stage that did not exist in the earlier drafts, and without it parity compares an empty package against a working one. **One deliberate non-merge**: the port keeps `contract/chat.ts`'s prompt model. Collapsing it into the SDK's `LanguageModelV4*` types would delete a conversion per wire, but `ChatHistoryMessage` is *built* in the server — `domain/chat/substrate/wire-history.ts`, `chat/engine/pipeline.ts`, `buddy/substrate/context.ts` and three more files — so adopting the SDK type mid-build either changes six server files, breaking the "no application file imports the new package" condition, or needs a shim, breaking decision 14. It is its own item after the swap. The port carries one request shape per wire, which is deliberately ours. **And one rule protects the board**: every open inference item that names a file this stage ports is either fixed in it or re-pointed to the file's new home before the leg is called done, because a rewrite that quietly drops a filed defect is how a rebuild ships the bugs the old package had already found. The items that need a decision rather than code (3595's second `generationOf` home, 3263's two booleans, 3279's capture question) are answered by the plan's own rules — one home, one mode, the capture's subject — so they are closed in the leg that ports their file, with the rule they settled named in the commit.
4. **Identity** (4666) — inside the new package.
5. **The record, internal** (4667) — the record and its two tests. The marks are **derived from the attempts**, so the new package still projects today's `Capability` including the mark fields, and parity continues to hold. Nothing about the record crosses the door yet.
6. **The cross-route stage** (4668) — `sibling-route` is added to the tuple **inside the new package** until the swap; adding it in contracts now would widen the live package's `FoldTier` and stop it compiling.
7. **Planners** (4669), then the two axes that never had one — the token count (4686's planner half, whose counter today lives inside a backend at `openai-compat/tokens.ts`) and image generation (4682's planner half, whose five leaves already exist in the chat generation block and have to move out of it).
8. **Space-fact selection** (4676) — beside the leaf set, possible once the record exists.
9. **Discovery polish** (4671) and **price** (4638) as a recorded audit unless the price sheets say otherwise.
10. **Residuals** (4653, 4654, 4658).
11. **The swap** (4685), and with it the work that cannot land anywhere else: the mark deletion and the eight server readers that name a mark, `factsSchema` on the wire, the client's typed leaf keys (4677) and the rows reading a leaf's source (4674), and explain (4670). Everything else that crosses the contract lands **earlier, in place, with its readers** — 4672 and 4641 at stage 0c, the leaf shapes at stage 0 — because a swap that also carries half the plan is the big-bang this design exists to avoid. What genuinely stays is the half whose only consumer is the record: a per-leaf source cannot be read before the record exists, and the record is built in the new package. The honest statement, narrower than an earlier draft's: **the new package's internals are isolated; a contract change lands where its readers are.**
12. **After the swap** — the parity harness's fate (deleted, or kept only where its fixtures document a shape), and nothing else; a stage that still needs a row for the old package means the swap was incomplete.

## Stored data and upgrade

- **`provider_rows`** stores `routes` as one JSON document and drops `wire`, `dialect`, `apis`, `serves` and their checks (4651). The numbered migration `0046` is generated on main; it is not in the lane. Every stored row rehashes at boot, so the migration's stale definition hashes repair themselves.
- **`plugins.manifest` also holds a manifest**, and activation re-reads `parsed.manifest.providers` while upgrade diffs consent against `prior.manifest.providers`. So the flat form is converted **at install, at activation and in the migration**, through one conversion function, and the migration rewrites `plugins.manifest.providers` too — otherwise an installed plugin keeps a flat manifest and a hash that disagrees by one byte refuses the owner's own plugin. Rollback is the previous definition hash, which the old code accepts.
- **`user_connections.declared`** (`DeclaredCapability`) and `prompt_cache` keep their shapes; new leaves are additive. No user row is rewritten for the record.
- **Embedding identity.** `connection.model` is in `EMBED_SPACE_FIELDS`; the model key may not change the string that enters `connectionFingerprint`, `embedSpaceOf` or the space tag. The re-derive in flight is 4655's; nothing here may cause a second one.
- **Catalog snapshots** keep `aliasOf`; the raw `canonical_slug` is not a column, and the identity derives the key from the persisted alias rather than adding one unless the fold needs it.

**What this moves, measured.** The value leaves do not move: `Capability` keeps its shape and the files importing `@orb/contracts/inference` (122 server, 82 client) do not change on account of the record. What changes is the fold and its post-pass set (fourteen files across `contracts/src/inference/capability/` and `inference/src/capability/`), the mark-reading accessors in `capability/reads.ts` (thirteen mentions in one file), and every site that mentions one of the **ten** marks — **25 production and 26 test files** by a count of the ten names (a broader search for `Estimated` finds 43 and 31 because it also matches the served-window flag and the explain value). One thing makes it a **wire** change rather than an internal one: `capabilitySchema` reaches the client through the strict `resolvedConnectionViewSchema` output parser, so the marks leaving and the client read that follows them land in the same release.

The expensive change is **not** the record. It is the identity (4666): seven spellings of one idea — `factsModel`, `factsModelFor`, `sameModelId`, `normalizeModelId`, `canonical_slug`, `alias_target`, `aliasOf` — across sixty-four sites, with `connection.model` inside the embedding fingerprint. That change collapses them into one name and must not add an eighth.

## Status

- **Landed:** 4636 (GPT-6.2 inherits its generation), 4639 (input leaf), 4640 (6.2 cache rows), 4642 (no invented output cap), 4643 (window vs maximum input), 4644 (per-row decode), 4646 (typed exclusivity), 4647 (no unsent inputs), 4648 (per-modality estimation), 4649 (turns in explain), 4650 (detection facts-only), 4652 (vLLM responses), 4655 (marks out of the hash), 4656 (Anthropic rows name their provider), **4651** (a row is a server with routes), **4679** (ADR 0015 amended rather than given a gate it never had).
- **Blocked:** 4664 (no surface asks for `n` or logprobs).
- **Decided, not carried:** direct Google's named-resource cache (Rejected), and `n`/logprobs (4664) — no surface asks for either, and a later surface makes them a leaf plus a result field, which is an ordinary change. 4664 stays blocked with the request contract as its wake path.
- **Folded:** the maximum-input explain fact is 4670's; dated-snapshot cache rows are 4666's.
- **Open:** 4638, 4641, 4653, 4654, 4658, 4659, 4660–4663, 4666–4678, 4680–4686. 4681 and 4680 are carried by the scaffold rather than fixed in the old package; 4678 was withdrawn, because knip's composed config already reads every workspace's entry exports.

## Coupled sites

What this plan touches outside its own package, so a change here never lands alone:

- **`docs/plans/buddy/design.md`** — the buddy is the case that proves 4672 and 4641; its model role needs a route that carries tools.
- **`docs/adr/0015-every-importable-module-directory-module.md`** — amended for the `plan/` grouping and for naming the temporary package.
- **`docs/law/Spine-TypeScript-and-Patterns.md`** — type law 8 (a location is derived from the shape) is this plan's rule, promoted.
- **`docs/law/Team-*/Tier-3b-Providers.md`** — the provider tier doc owns the vendor facts the rows cite.
- **`docs/law/ai-sdk-surface.md`** — the SDK surface ledger this plan reads; 4690 corrects it.
- **`tests/support/README.md`** and **`docs/law/Spine-Testing.md`** — the testkit doors and the law every case here follows.
- **`tooling/src/mutation-run/lib/targets.ts`**, **`vitest.stryker.config.ts`**, **`knip.ts`**, **`.dependency-cruiser.ts`**, **`eslint.config.ts`** — the gates that name packages and files by hand.

## Rejected

Adopting models.dev at runtime (a third-party read-time dependency, one trust tier, no vendor cite, its own documented default leak). A per-model curated row — a row per generation goes stale, cannot be discovered from the provider, and is the onesie-twosie the family patterns replace; curated rows describe a *family or a route*. A connection that stores a chosen route. A third capability level per router upstream. A probe that decides protocols. A `Pick` as the whitelist. A per-leaf switch inside the projection or the explainer. Per-provider code in a builder. Invented limits in either direction. Copying a value or a mark into a hashed embedding field with no user action. Service tiers, video generation, realtime and transcription until a surface can consume them. **`audio` and `file` attachments are the one exception to that rule as first written**: item 4114 asks for exactly that surface, so they are pending work rather than a pile that stays unsent — the leaf already exists, and what is missing is the consumption path. Nothing else joins them without a named consumer. A named-resource cache action for direct Google, whose reference half is built and validated (`backends/google/options.ts:14-35`) while the missing half is a remote resource lifecycle with a TTL and a storage bill. A compatibility layer or alias for the record, a `Capability` v2, or a dual write. A second package that outlives the swap.

## Test plan

**Instrumentation as we build, not after.** Both instruments exist and both carry a hand-maintained registration, so deciding now is the difference between them covering the new package and silently skipping it.

- **Property tests (`fast-check`)** — six suites use them today and the arbitraries live in `tests/support/node/arbitraries/{kit,server,buddy}.ts`. **There is no inference module**, so the scaffold's gate commit adds `arbitraries/inference.ts`; the law's shape applies (one module per package, the preset's pinned seed, every property fails on a planted break before it lands). Five properties earn their place, because each covers a space a table cannot:
  1. **Identity is idempotent and canonical** — folding an id twice is folding it once, every dotted, dashed and dated spelling of one model lands on one key, and two known-distinct pairs never collide (a `-free` variant with its paid model, a preview with its GA id). The negative half is the valuable one.
  2. **The projection round-trips at runtime** — `valuesOf(factsOf(v))` deep-equals `v` for a generated capability. The generated value *is* the expected one, so this does not trip `no-subject-derived-expected`.
  3. **Explain covers every leaf** — for a generated block, the walk yields exactly one fact per schema leaf under `LEAF_GRANULARITY`, and none for something the declaration does not name.
  4. **Compose is complete and enumerable** — the check walks the whole cartesian product of axis candidates, and for every combination either a plan satisfies each stated requirement or the refusal names at least one unmet axis. Never a plan that violates one, never a combination skipped.
  5. **The count is monotone and labelled** — a longer prompt never counts fewer tokens, and every count names the mechanism that produced it.
- **Mutation (`pnpm test:mutation`)** — `vitest.stryker.config.ts` already refuses an unclassified project at config load (`assertEveryLaneClassified`), so a new test tree joins an existing project and is classified for free. What is **not** automatic is the target list: `tooling/src/mutation-run/lib/targets.ts` names files by path with a reason (46 today), and it names two inference files — `backends/openai-compat/chat.ts` and `resolve/resolve-task.ts`. **A target is added in the same landing as the file it names, and its score is reported in that landing's report** — never a batch at the end, which is both a long run and a score nobody acts on because the code has moved on. `pnpm test:mutation --targets` runs the list; a landing runs only the targets it touched. The port repoints `resolve-task.ts` if it renames it and adds the floor as each floor file lands: `capability/synthesize.ts`, `capability/record.ts`, `plan/compose.ts`, the identity fold. It does **not** add the backends: a fetch wrapper or an SDK adapter is mostly equivalent mutants, and a survivor there teaches nothing. The score rule already holds — only killed mutants count, and a zero-kill exit is a violation.

**What the law requires, because it decides where each case lives.** Kinds are suffixes and the suffix owns the compiler world (`tooling/src/floor/testing/test-kinds.ts`): `.test.ts` Node unit, `.int.test.ts` Node integration, `.contract.test.ts` Node contract, `.test-d.ts` Node type-only **compiled by `pnpm typecheck` and never run**, `.dom.test.ts` DOM declarations without a DOM runtime, `.ct.tsx` rendered. A test sits in the directory that mirrors the source it covers and its filename names the behaviour (`tests/<pkg>/<mirror>`); one feature suite beats a file per module. Every `@orb/inference` module with an emitted export needs a unit, integration or contract case (§5) — hidden behind a door is not exempt, and the parity harness is not a substitute for it. Determinism is a correctness property (§3): the frozen clock and seeded ids, never `Date.now`, `Math.random` or an unseeded `typeid`. An absence assertion needs a positive control in the same wiring (§0, §6). An expected value may not be produced by the subject under test (`orb/no-subject-derived-expected`), which is what makes a differential harness legal and a copied oracle illegal. `expect.requireAssertions` is on, so no case is assertion-free.

- `.int.test.ts` — a generation fact only a router states resolves on a direct route that lists no window, after a restart with a cold mirror, with its source named; the same fact on the router's route uses the advertised value; a curated cite outranks it.
- `.int.test.ts` — an embedding connection's generation id is identical warm and cold and across a mark-only catalog edit; a real model change still produces the confirm; the canonical key does not change the space tag.
- `.int.test.ts` — a route's output cap is never taken from `top_provider`; an upstream cap is labelled as the upstream's. Modalities do not cross onto an `auth: endpoint` row.
- `.int.test.ts` — a server with two route entries serves chat on one and an Anthropic format on another through one connection and one key; a route the deployment lacks fails at send with its name; the connection stores no chosen route.
- `.contract.test.ts` — a flat plugin manifest is converted to one route entry at install and in the migration, and no reader accepts the flat form after that.
- `.test.ts` — every planner returns a plan or named reasons, and each wire's mapping is pinned; a new wire fails `tsc` in every `Record<Wire, …>`. A tool task on an OpenAI model that states tools only on Responses sends there once 4672 has added the route and the cell; until the selector replaces `auto`, a multi-route chat row resolves to the first route serving the kind.
- `.contract.test.ts` — `Values<Facts<G>>` and `G` are mutually assignable for every generation block; a set-valued leaf stays atomic and `tools` merges by field. **This one names internal types, and inference suites may name only door types**, so it is a `PACKAGE_TEST_REACHES` entry with its reason — the package's type-contract rule is deliberately absent because the credential firewall holds internals behind the door.
- `.test-d.ts` — identity folds dotted and dashed spellings and a dated snapshot, and refuses to merge a free variant with its paid model or a preview with its GA id.
- `.int.test.ts` — a runtime walk enumerates the zod leaves and asserts the record supplies exactly those; a leaf added without a fact fails the walk.
- `.test.ts` — no capability fact row names an `estimatedBy` or `derivedBy` mark path, **with a planted control**: deleting a mark fails the case and the same wiring passes before the deletion.
- `.test.ts` — a token count names the mechanism that produced it, and an uncounted route is labelled estimated rather than measured.
- `.int.test.ts` — a malformed catalog row is skipped with a reason, and an unchanged refresh publishes nothing. Explain reports the winning attempt per leaf, with its source, cite and derivation, for every kind, and the catalog-miss note appears when the model list was read and had no row.
- `.int.test.ts`, differential — the conformance fixtures run against both packages with a per-fixture diff, and the harness compares resolved values and captured wire bodies across a stated matrix of routes and tasks. The matrix's expected bodies are **stated**, never derived from the package under test.
- `.repo.int.test.ts` — the new package has no consumer outside its own test mirror, proved by a grep in a case; the swap leaves application import specifiers byte-identical.

Two consequences for the build. A module lands **with** its mirrored case, or the package is already behind the presence rule. And the first module sets the mirror, so the scaffold names the test tree in the same gate commit as the lint rows.

## Questions, all closed

All five are closed, and their answers live where they are used rather than in a list nobody reads:

- **A router-upstream pin** — no connection exposes one and this plan adds none (decision 2). Forcing an upstream is the router's configuration; a stored pin would lie the moment it re-routes.
- **Effort freezing to protect a cache prefix** — not done; effort is a request parameter that never enters the prompt (the reasoning section above). The replay mode is the fact that can move a prefix, and it is the planner's.
- **`n` and logprobs** — decided not to carry until a surface asks; 4664 is blocked on the request contract as its wake path.
- **The string rule's home** — type law 8 in `docs/law/Spine-TypeScript-and-Patterns.md`, beside the variant half.
- **ADR 0015's phantom layout gate** — amended, not built: it now states that no check enforces the two root files, names knip (4678) and the door rules as what catches the consequential case, and rules the `plan/` grouping exception explicitly instead of widening by analogy.

## Evidence base

Two catalogues were written for this plan and the plan's shapes are drawn from them: `reports/code-reviewer/2026-12-04-opencode-axis-shapes.md` (six axes, verbatim types from the pinned OpenCode clone, and what it does not have at all) and `reports/code-reviewer/2026-12-04-our-axis-shapes.md` (the same six axes against our contracts, with the ten ranked gaps). The full-package reads they build on are `2026-12-03-inference-full-read.md` and `2026-12-03-opencode-full-read.md`. Three adversarial reviews of this document, plus a board audit, produced the corrections recorded above; none of them is appended here, because the plan is meant to be readable without them.
