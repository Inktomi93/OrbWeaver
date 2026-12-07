---
kind: law
status: active
updated: 2026-12-04
---

# Model-facts rebuild: the record's shape, the axis inventory, and the measurements

The detail behind `docs/plans/model-facts/design.md`. The plan states the rulings and the order; this
doc holds the type shapes, the per-axis inventory and the numbers those rulings rest on. **Read both.**
A reader who acts from the plan alone has every decision; a reader who changes a leaf, an axis or a
measurement needs this file.

## The record's exact shape

The record's depth follows the merge, never optionality: an optional block the merge recurses into is
recursed into by the record, and a required block the merge treats as one value is one fact. A required
leaf is never `absent`, and `tools` has one absence spelling, not `{outcome: "stated", value: undefined}`.
The merge stop-set is three rules, not one: `tools` merges one level, `structuredLimits` merges per
field, and a stated `sampling` set replaces whole.

Granularity is **semantics, not shape**, so it cannot be derived from the type. It is declared once in
contracts, and the fold, the record, the explainer and the client's editor rows all read it:

```ts
// contracts: the one declaration of leaf granularity
// Keys are TUPLES typed against the block, never dotted strings: type law 8 applies here too.
export const LEAF_GRANULARITY = [
  { block: "generation", keys: ["reasoning"], mode: "perCell" },
  { block: "generation", keys: ["output"], mode: "perCell" },
  { block: "generation", keys: ["context"], mode: "perCell" },
  { block: "generation", keys: ["tools"], mode: "fieldMerged" },
  { block: "generation", keys: ["image"], mode: "fieldMerged" },
  { block: "generation", keys: ["output", "maxTokens"], mode: "atomic" },
  { block: "generation", keys: ["output", "structuredLimits"], mode: "fieldMerged" },
  { block: "generation", keys: ["context", "settable"], mode: "atomic" },
  { block: "generation", keys: ["input"], mode: "perMember" },
  { block: "generation", keys: ["output", "modalities"], mode: "perMember" },
  { block: "generation", keys: ["turns"], mode: "perCell" },
] as const satisfies readonly GranularityRow[];
```

A key no row names is one atomic fact. `sampling` is in no row: it is one fact because a stated set
replaces whole, the rule the fold already applies. `reasoning`, `output` and `context` are required
blocks whose fields are each a fact, so they carry `perCell` rows. Contracts sits below both packages,
so the record and the fold read one declaration. The table is in
`packages/contracts/src/inference/capability/granularity.ts`.

A leaf is `{ outcome: "stated", value, attempts } | { outcome: "absent", attempts }`. An attempt is
`{source, step, value, outcome, won}` in the order it was tried, its outcome `stated`, `estimated`,
`catalog-miss` or `absent`, so absence is a union outcome and never a missing key. A derivation stage
is a source, and one total `Record` over the sources names them. What a mark says is the winning
attempt of the leaf it marks.

**Derive the record with one projection per block, never one generic recursion.** A `Facts<B>` mapping
plus a `Values<B>` projection compiled against `GenerationCapability` with the repo's flags (`strict`,
`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`) fails in both directions: the projection loses
the source's optionality, so neither type is assignable to the other. The plain form makes every key
required, an intersection of a required half and an optional half passes one direction only, and
flattening that intersection drops the modifiers again, because a homomorphic mapped type over an
intersection does not preserve per-member optionality.

A projection per block is a mapped type that names its optional keys. Each has its `.test-d.ts`, there is
no runtime branch, and a new leaf fails `tsc` until the projection names it.

Four things that are not obvious and are the difference between this and a broken record:

1. **Granularity comes from `LEAF_GRANULARITY`** — not from the shape, and not from a local copy.
   Atomic means one fact; field-merged means one fact whose value merges per field; per-cell means
   each cell is a fact, which is what preserves per-member provenance for `turns` and `input`. That
   provenance is not cosmetic: a guessed turn cell changes behaviour (`isTurnEstimated` in
   `packages/contracts/src/inference/capability/reads.ts`), and a guessed input member drives a client row.
2. **`kind` is never a fact**, and the mapping is per block: `capability.kind === "generation"` still
   narrows.
3. **`Exclude<V, undefined>` on the stated outcome removes the second absence spelling**, and
   `undefined extends B[K]` decides which a leaf gets — from the schema's optionality, not from a
   merge rule.
4. **The wire needs its own schema, derived.** `valuesOf` crosses as `capabilitySchema` through the
   strict `resolvedConnectionViewSchema` output parser, and per-leaf sources need a `factsSchema`
   built from `capabilitySchema` by mapping each leaf through `LEAF_GRANULARITY`.

**What enforces it, because assignability alone cannot catch the depth error:** a `.test-d.ts`
asserting mutual assignability for every block, **plus one assertion per granularity class** —
`sampling` is one fact, `tools` is one field-merging fact, `turns` is per cell, `input` is per member
— plus the runtime walk that enumerates the zod leaves. A wrong recursion round-trips perfectly,
which makes the per-class assertions the decisive half.

## The axis inventory

Every axis gets the same four things, or a stated reason it does not need them: **capability shape ·
planner or builder · request spelling · reply normalisation.**

**The one rule across the axes.** The generic is a default; the specific is a statement. A fact moves
up to the model only when it is the same on every route — a nested block merges one level, a whole-set
leaf such as `sampling` replaces whole. Sampling, tools, structured, reasoning, turns, cache and price
are the route's.

| axis | capability | planner | request | reply | state |
| - | - | - | - | - | - |
| sampling | ranges + 33 `SamplerKnob` spellings | `packages/inference/src/plan/sampling.ts` above the knob stage: the carriage the resolved route entry states, the row's body spelling, a drop warning for a sampler carried nowhere | the plan's writer, called once the tokenizer has resolved a word bias | — | 4675: 8 stated against 33 |
| tools | block + `SENDS_TOOLS` | `packages/inference/src/plan/tools.ts`: forced, `auto` or `none`, each demanded or a fallback (the withdrawal of an uncarried offered set is one), or the reason a forced choice has no tool to force; the structured planner carries the chosen choice | per api | normaliser | 4672: the api choice. Reasoning against a forced choice is a conflict row in `packages/inference/src/plan/compose.ts` |
| two axes at once | — | **nobody** | — | — | 4669 must own it: `requiresReasoningOff` is the only link between tools and reasoning, and "a turn needing tools *and* a schema *and* a reasoning level" has no home |
| token count | `features.tokenizeApi`, a route feature | **none — a backend owns it** (`packages/inference/src/backends/openai-compat/tokens.ts:115`, reached from the history fit at `packages/server/src/domain/chat/engine/pipeline.ts`) | the route's `/tokenize` | — | 4686: the counter exists, in the wrong place and at the wrong level |
| image generation | **five leaves exist** (`generation.ts:432-439`) plus `features.images` | **none** | `packages/inference/src/backends/openai-compat/images.ts` spells it | the backend's own schemas | 4682 is a **reshape**: the leaves move out of the chat generation block |
| structured | one boolean | **yes, the exemplar** | per api | **yes** | 4660: boolean vs shapes |
| reasoning | modes, effort, budget | **no** | `applied-effort` read-back + funnel policy | partial | 4669 |
| turns | prefill, roles, system | **no** | history builders | — | 4669 |
| cache | `CachePolicy` | **yes** (`explicitCachePlan`) | marker placement | — | Google resource decided against |
| failure | `PROVIDER_ERROR_KINDS` (closed) and `WARNING_CODE` with per-code payloads | — | — | the tRPC mapping and the client's refusal copy | the vocabulary is typed and crosses into the app |
| limits | window, maxInput, maxTokens | data | — | — | the record |
| modalities | `input`, `output.modalities` | data | — | — | 4662: two unread fields |
| embedding / rerank | own shapes | data | per wire | per wire | 4666, 4676 |
| agent-sdk | inherits | — | its own limits | — | 4653 |
| video / speech / transcription | not built | — | — | — | deliberate (Rejected) |

### Sampling, drawn

The upper API is one set; every provider is a spelling under it.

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

A catalog that lists a knob is a **name**, not a range; ranges live in the upper API, and a measured
statement outranks the list when a route strips a knob upstream.

### Structured, drawn

One planner, one reply normaliser, provider differences as wire tables.

```
 structured plan  caller states schemas or tools + choice
        │
        ├── native carrier      response_format · output_config.format · responseJsonSchema · outputFormat
        ├── tool carrier        a forced structured tool where no native carrier compiles
        ├── wire tables         NATIVE_CARRIER · COMPILED_CARRIER · SENDS_TOOLS   (Record<Wire, …>)
        └── route data          structuredMode · strictJson · structuredLimits · tool choice · the api
```

The tables answer one question and no more: **does this wire have a native carrier at all.** They
cannot say which carriage *this api* uses — that is `response_format` on chat against `text.format`
on responses, both inside `openai-compat`. The planner chooses from the route's `structuredMode` and its
api; the backend emits.

### Caching, drawn

Some routes cache a prefix automatically, some need a marker at a chosen position, some a request key.

```
 CachePolicy   action: none | markers | automatic-request
               format: cache-control | openai-breakpoint
               ttl: 5m | 1h · retention: in_memory | 24h · depth: 1..20 · breakpoint budget
        │
        ├── anthropic    cache_control on the last blocks, system prompt first; a few
        │                breakpoints; lookback ~20 blocks; 5m/1h; writes priced higher
        ├── openai       automatic prefix cache plus an optional request key
        ├── google       implicit cache only; an explicit cachedContents resource is
        │                decided against (`packages/inference/src/capability/sources/curated/google.ts:18`), so no policy member names it
        ├── deepseek     automatic disk cache, no markers
        ├── vllm/llama   automatic prefix cache, no markers
        └── openrouter   forwards a content-part marker to Anthropic only, drops a
                         message-level one; an unknown ttl answers 200 and drops the block
```

The user chooses the policy, never a wire position. Response caching (replaying a stored answer) is a
different axis with its own control.

## Errors, warnings and logs

The vocabulary is typed. `PROVIDER_ERROR_KINDS` is a closed tuple (`packages/inference/src/contract/errors.ts`)
read by the tRPC mapping, the credential revoke path and the buddy loop. `WARNING_CODE`
(`packages/contracts/src/inference/warnings.ts`) is a closed enum whose detailed members carry a
payload: a dropped sampler knob names itself, the partial value and the cause. An error's kind is the code
the client maps to copy and the retry and credential guard act on, never a string a user sees; a turn no
route composes is `uncomposable`, its routes and rows as data (`uncomposableDetail`). The one deliberate exception is context overflow, where a 400's only signal is prose: a named
parse (`overflowsContext` in `packages/inference/src/backends/http/error-classify.ts`), not a pattern to
copy.

## The package layout and the gates it must satisfy

`@orb/inference` has four homes beyond its original areas: a model key, a route entry with a selector, a
planner per axis, and the fact record. Each has its own area, so the package does not become a set of
siblings that import each other.

```
src/
  index.ts                 the door and the composition root: re-exports and wiring only
  contract/                internal types — the floor
  identity/                model key, route key, alias fold; pure, kit only
  capability/              record.ts, synthesize, floor, families, explain, sources/{advertised,curated,measured}
  catalog/                 discovery: detect, endpoint, google, keys, listing, mirror, openrouter, rows
  plan/                    one file per axis: structured, reasoning, turns, cache, sampling, media, tokens, tools,
  │                        compose, plus request.ts — the chat request resolver, the knob builder, a floor function
  route/                   route entries, api selection, the selector
  resolve/                 task to resolved request: task, chat, embed, side-gen, coherence, precedence,
  │                        availability, behave-as, heal, operation-capabilities, index
  roles/                   task-level clients: chat, side-gen, structured turn, executor; the mirrors, warms and
  │                        id-taking reads the root wires
  backends/                dispatch.ts + index.ts — the one dispatch point
    agent-sdk/             the SDK host: catalog, env, executable, execution, log, runner
    anthropic-messages/  google/  http/  local-light/  language-model/  openai-compat/  wire/
```

**The filing rule is three tiers, not a ladder.** The wire names are historical; renaming one is a data
change across rows and cells for no behaviour, so they stay.

```
SHELL   roles > resolve > route > catalog          may import the wire and the floor
────────────── cut ──────────────
WIRE    backends                                   may import the floor only
────────────── cut ──────────────
FLOOR   plan > capability > identity > contract    imports kit and contracts, and itself
```

`INFERENCE_TIERS` in `tooling/src/eslint/inference-tiers.ts` lists every area, top tier first, and `LAYER_DIRECTION` in `.dependency-cruiser.ts` builds one `inference-<area>-below-<area>` rule per area from it that refuses every area above. Dep-cruiser rule `inference-area-classified` refuses an import of an inference file outside a listed area and the door, and `inference-no-own-door` refuses the door from inside the package, so no file relays an edge past the tiers.

**What decides the details, and it is not negotiable:**

- **`package-parent-climb`** lets a relative import inside a package's `src` climb one directory; deeper
  is `#src/` or the module's front door. **`package-subpath-crossing`** refuses an aliased `#src/` import
  into anything but a grouping file or an `index.ts`. A one-climb import into another area's internals is
  legal (`packages/inference/src/resolve/resolve-task.ts` reaches capability internals), so an area's
  `index.ts` is a front door, not a wall. Both are policy rules in `.dependency-cruiser.ts`.
- **`INFERENCE_TIERS` in `tooling/src/eslint/inference-tiers.ts` classifies every area** as grouping or directory.
  `plan/` is a grouping area by ADR 0015: a caller names the planner it needs and adding an axis edits no
  list. A barrel file in `plan/` would become a hand-maintained list of planners.
  `tests/tooling/native-inference-area-classification.test.ts` fails a directory the table does not list and a listed area the tree no longer holds.
- **`TEST_CONSTANT_HOMES` and `SUBPATH_LEAF_IMPORTERS` entries are per-file admissions** naming paths: a
  moved file needs its row repointed, a deleted one needs its row deleted. A row names exactly the symbols
  its tests import.

## Dependencies

`@huggingface/transformers` **is** the `local-light` wire (D39, the keyless any-box tier): in-process
transformers.js/ONNX behind a worker, the embedder and cross-encoder reranker every install is seeded
with. The OpenRouter route runs on `@ai-sdk/openai-compatible` (the plan's decision 17): the router frames
middleware in `packages/inference/src/backends/openai-compat/router-frames.ts` reads what the compatible schema
strips. `ai` stays for `wrapLanguageModel` and `extractReasoningMiddleware`, `@ai-sdk/provider` is the
abstraction every wire implements and nothing typechecks without it, and `pnpm knip` owns "declared but
unused" for every workspace.

## What is inference, and what is not

The test and the rule that moves a thing toward the data are in `docs/plans/model-facts/design.md`.
The table below holds each concept's home and its reason.

| concept | where it lives | why it is not inference |
| - | - | - |
| **turns, as content** | `server/src/domain/chat/assembly/` | this decides who speaks and what they say; inference receives an **assembled** history and never builds one |
| **turns, as capability** | `generation.turns` in contracts and the turns planner (4669) | this is what the route accepts — a mid-conversation system row, prefill, a role floor — and the spelling of each is the route's |
| **the history fit** | `domain/chat/assembly/{history-budget,budget}.ts` | the policy of how much to send is the chat domain's; inference supplies the numbers and the count (4686) |
| **tool execution** | `server/src/domain/tool-use/` | running a tool and holding an approval is a domain; the tools capability and request are inference's |
| **the connection lifecycle** | `server/src/domain/connection/` | a user's server, key, bindings, admin rows and boot rehash are app state; inference is handed a resolved connection |
| **memory** | `server/src/domain/chat/memory/` | digest and recall are features; "memory" never means context compaction |
| **the buddy's shell** | `packages/workbench/` | a permission-locked child process (D363), server-only, injected through `InferenceDeps` (`packages/inference/src/contract/runtime.ts`) |
| **the token estimate** | `kit/src/tokens` | labelled, never billing truth; the count planner (4686) is inference's because the mechanism is the route's |
| **the preset axis** | `contracts/src/preset` | postures are product settings; a route says whether it honours a knob, never which posture to want |
| **plugin authoring** | `plugin-sdk`, `plugin-toolchain`, `showcase-plugins`, `default-content` | authoring and shipped content, not a request |
| **the embedding identity hash** | `server/src/primitives/embedding-generation/` | selecting space facts belongs beside the leaf set (4676); the row and the re-derive stay with the database |

Three things outside the package stay there, and the reason is the dependency direction:
**`contracts/.../capability/reads.ts`** (thirty accessors, `requirementMet`) and **`wire-limits.ts` +
`wire-subset.ts`** (the grammar engine) — contracts depends only on kit, consumes all three itself,
and the client may import contracts and nothing above it, so an engine contracts calls cannot live
above contracts. **`kit/src/model-name`** is a display matcher — *"Nothing routes, resolves, or
persists on this string"* — so the identity key (4666) must not fold into it.
**`packages/inference/src/contract/chat.ts`** owns the request's tools and tool choice (the SDK's types) while `toolsCapabilitySchema`
lives in contracts, and that split is the boundary working: the client is shown what a route accepts,
only the server builds a request.

## Stored data, measured

- **`provider_rows`** stores `routes` as one JSON document and drops `wire`, `dialect`, `apis`,
  `serves` and their checks (4651). Every stored row rehashes at boot, so the migration's stale
  definition hashes repair themselves.
- **`plugins.manifest` also holds a manifest**, and activation re-reads `parsed.manifest.providers`
  while upgrade diffs consent against `prior.manifest.providers`. Activation parses the bundle bytes,
  and every read of the column parses through `storedPluginManifestSchema`, so both reach the flat
  form only through `providerDefSchema`, the one conversion. The column is therefore not rewritten.
  The migration copies a flat row's whole feature block onto both levels and holds no key list; the
  stored-row read keeps each level's own leaves, an empty level is absent, and the boot rehash writes
  the canonical row, whose hash equals the one activation computes from the manifest. Rollback is the
  previous definition hash, which the old code accepts.
- **`user_connections.declared`** (`DeclaredCapability`) holds the server's own features in `server`
  and each route's own statements in `routes`: features, a capability patch, `extras` and the
  request-body pair, keyed by `DeclaredRouteKey`. A connection's old facts held on every route it
  offers, so the migration copies them to an entry for every route key of its row and drops the
  `extras` column. `prompt_cache` keeps its shape. No row is rewritten for the record.
- **Embedding identity.** `connection.model` is in `EMBED_SPACE_FIELDS`; the model key may not change
  the string that enters `connectionFingerprint`, `embedSpaceOf` or the space tag. The re-derive in
  flight is 4655's; nothing here may cause a second one.
- **Catalog snapshots** keep `aliasOf`; the raw `canonical_slug` is not a column, and the identity
  derives the key from the persisted alias rather than adding one unless the fold needs it.

**The wire.** `capabilitySchema` reaches the client through the strict `resolvedConnectionViewSchema` output
parser, so a change to what the record carries and the client read that follows it land in the same
release. `connection.model` is inside the embedding fingerprint, so the model key is the one name for a
model identity and a second spelling of a model is never added.

## The cases the work order assumes

The plan's test section expects these cases.

- A router-stated fact resolving on a direct route that lists no window, after a restart with a cold
  mirror, with its source named; the same fact on the router's route using the advertised value; a
  curated cite outranking both.
- An embedding connection's generation id identical warm and cold and across a mark-only catalog
  edit; a real model change still producing the confirm; the canonical key not changing the space tag.
- A route's output cap never taken from `top_provider`; an upstream cap labelled as the upstream's;
  modalities never crossing onto an `auth: endpoint` row.
- One server with two route entries serving chat on one and an Anthropic format on another through
  one connection and one key; a route the deployment lacks failing at send with its name; the
  connection storing no chosen route.
- A flat row stored before the routes migration, with leaves of both levels, reading back as its flat
  manifest parses, and the owner's unchanged plugin activating on the claim the boot rehash moved.
- Every planner returning a plan or named reasons, each wire's mapping pinned, and a new wire failing
  `tsc` in every `Record<Wire, …>`; a tool task on an OpenAI model that states tools only on Responses
  sending there.
- Two servers on one wire and api that state different route features, each planner and backend giving
  each its own answer; a vLLM-style row carrying its own-server samplers on every api it serves.
- The record: mutual assignability for every block, one assertion per granularity class, and the
  runtime leaf walk. This names internal types that no door forwards, so it reaches them through the
  `TEST_CONSTANT_HOMES` row for `packages/inference/src/capability/record.ts`.
- Identity folding dotted and dashed spellings and a dated snapshot, refusing to merge a free variant
  with its paid model or a preview with its GA id.
- No capability fact row naming its leaf with a string: every row's keys sit under a leaf the zod walk
  enumerates, **with a planted control**: a row naming a leaf its root lacks fails the case.
- A token count naming the mechanism that produced it; an uncounted route labelled estimated rather
  than measured.
- A malformed catalog row skipped with a reason, and an unchanged refresh publishing nothing; explain
  reporting the winning attempt per leaf with its source, cite and derivation, for every kind, and the
  catalog-miss note appearing when the model list was read and had no row.

## The witness table, in full

Where a seam can drop something, the list of what it can state is derived from the type and the verdict
is a total `Record`. The image wire is the worked example:

```ts
const IMAGE_FEATURES = ["prompt", "negativePrompt", "n", "size", "aspectRatio", "seed", "edit"] as const;
type Unlisted = Exclude<keyof ImageGenerateRequest, (typeof IMAGE_FEATURES)[number]>; // must be never
type Witness = "carried" | `dropped: ${string}`;
const OPENAI_IMAGES_WITNESS = {
  prompt: "carried", negativePrompt: "carried", n: "carried", size: "carried",
  aspectRatio: "dropped: the images API has no ratio channel", seed: "dropped: the images API has no seed channel",
  edit: "carried",
} satisfies Record<(typeof IMAGE_FEATURES)[number], Witness>;
```

A new field on the request fails the `Exclude` check, a new wire fails the `Record`, and a case per wire
walks the table: every `carried` feature appears in the captured body, every `dropped:` feature appears
in the returned warnings. The other two seams take the same shape — a vendor's reported metadata
against who reads it (4692) and a stream's frame kinds against mapped-or-refused (decision 18). The
check is a case per wire, not a lint rule, because no linter can see that a returned warning was
ignored two layers down.

## The don't-hand-roll list

| need | the existing thing |
| - | - |
| a scripted provider reply | `finiteReplies` (`@orb/testkit/iso`) |
| an operator key | `readMainEnv` + `operatorKey` |
| an outbound request | `wrapFetch` — `no-raw-egress` refuses a bare one |
| a cache plan | `explicitCachePlan` / `automaticCachePlan` |
| image byte normalisation | `createImageNormalizer` |
| a folded knob set | `effectiveKnobReadings` |
| a closed set with total dispatch | `as const` tuple + mapped `Record` + `assertNever` |
| a planned move, an import rewrite | `move-module-files`, `rewrite-import-specifiers` |
| the work board | the `board_*` tools in a primary session, `pnpm doc` elsewhere |
| a dead-member sweep | `pnpm unwired scan` / `hits` |
| a tree or env inventory | `proj-tree`, `proj-stats`, `env-names` |
| a session's own tool use | `agent-trace` |
| a property generator | `tests/support/node/arbitraries/{kit,server,buddy}` |

## The planner inventory

| what | home | role |
| - | - | - |
| structured: `planStructuredFor`, `requireStructuredPlan` | `packages/inference/src/plan/structured.ts` | the planner, with the reply normaliser beside it |
| cache: `explicitCachePlan`, `automaticCachePlan` | `packages/inference/src/backends/wire/cache-control.ts` | the planner of marker placement |
| media: `planImageRequest`, `imageNormalizerFor` | `packages/inference/src/plan/media.ts` | the image planner and normaliser; a backend sends the plan |
| `effectiveKnobReadings` | `packages/inference/src/resolve/effective-knobs.ts` | a knob stage that refuses nothing; the planner above it decides |
| `effortWordOf` | `packages/inference/src/backends/wire/applied-effort.ts` | a read-back of a plan off a request; it proves a backend emitted what the planner chose |
| tools | `packages/inference/src/plan/tools.ts` | the choice offered tools ride under, a forced choice's `auto` fallback, the one rule every wire answers tools its route cannot carry with (an offered set is withdrawn with a warning, a forced choice or terminal declarations are refused, both as `tools-uncarried-*` conflict rows), and the parallel tool-call switch with a per-wire row |
| reasoning | `packages/inference/src/plan/reasoning.ts` | the reasoning policy; each route entry states its spelling, with the wire's as the default |
| turns | `packages/inference/src/plan/turns.ts` | the prefill |
| sampling | `packages/inference/src/plan/sampling.ts` | the route entry's carriage, keys, envelope and stage order, and the drop warning |
| token counting | `packages/inference/src/plan/tokens.ts` | the count plan; the backend that owns the route's `/tokenize` counts |
| combining the axes | `packages/inference/src/plan/compose.ts` | the one composer; a turn needing several axes at once is composed there |

## The build rules, in full

**A key is branded or structured; a string is neither.** `ModelId` is already branded
(`modelIdSchema`), so the model key **returns a `ModelId`** and never a `string`. The route key is a
**structured record of branded members** — `ProviderId`, `Wire`, `ChatApi`, `DeclaredPath`, `NativeChatApi`,
`SamplerEnvelope` — not a concatenated string, so there is nothing to parse and nothing to mis-split.
Every leaf is addressed by a **key tuple typed against its block** (type law 8), including inside
`LEAF_GRANULARITY`. No `as` at a boundary and no suppression: `orb/no-raw-id` and `orb/no-unsafe-cast`
already enforce the first.

**The seam carries what a test must control.** `InferenceDeps` injects `fetch`, `now`, `ids` and the stream
source, so a real wire runs against a **scripted reply plan** with no network and no clock.
`finiteReplies` (`@orb/testkit/iso`) refuses past the end, **refuses a plan with replies left**, and
rethrows its refusal at disposal — so a case cannot pass by making a request that never happened, and
a spare reply cannot claim a request that did not. The three gates that forbid the alternatives are
`CLOCK_SYNTAX`, `sole-env-reader` and `no-raw-egress`.

**A change should be one edit.** A difference shared by every server on a wire is a table row, a difference one server states is a route feature or a curated row, every axis is one file in
`plan/`, every leaf is one entry in the record, and a new capability leaf fails `tsc` until the
record, the projection test and the client row agree. If a change needs two files in two areas, one of
them is in the wrong place.

**Mutation targets.** `tooling/src/mutation-run/lib/targets.ts` names files by path with a reason. A landing runs only the targets it
touched, and a zero-kill exit is a violation.

## The five properties, in full

1. **Identity is idempotent and canonical** — folding an id twice is folding it once, every dotted,
   dashed and dated spelling of one model lands on one key, and two known-distinct pairs never collide
   (a `-free` variant with its paid model, a preview with its GA id). The negative half is the
   valuable one.
2. **The projection round-trips at runtime** — `valuesOf(restate(floor, source, v))` deep-equals `v` for a generated
   capability. The generated value *is* the expected one, so this does not trip
   `no-subject-derived-expected`.
3. **Explain covers every leaf** — for a generated block, the walk yields exactly one fact per schema
   leaf under `LEAF_GRANULARITY`, and none for something the declaration does not name.
4. **Compose is complete and enumerable** — the check walks the whole cartesian product of axis
   candidates, and for every combination either a plan satisfies each stated requirement or the
   refusal names at least one unmet axis. Never a plan that violates one, never a combination skipped.
5. **The count is monotone and labelled** — a longer prompt never counts fewer tokens, and every count
   names the mechanism that produced it.

## The record's three riders

**The statable-leaf whitelist is the patch schema**, not a `Pick` or a second list:
`capabilityOverrideSchema` is `.partial()` + `.strip()` for generation, `declaredCapabilitySchema` the
narrower `.omit({…}).strict()` form (`override.ts:52-111`). The patch is a strip document, so "it
refuses an undeclared leaf" is true for `declared` and false for a generation override — do not write
a test that assumes otherwise.

**A fact carries every attempt.** The eleven resolver stages (`packages/contracts/src/inference/capability/explain.ts:31-43`) are not
the six evidence tiers: `endpoint-posture`, `server-tool-choice`, `trained-window`, `served-window` and
`route` are not on the ladder. The client reads both the winner and the catalog-miss note off the
attempts (`packages/client/src/features/credentials/lib/connection-explain-model.ts:58,167-171`); collapsing an
attempt to a tier would drop five sources and the miss silently.

**Two tests are the enforcement**, because a type can be believable and still wrong: a runtime walk
that enumerates leaves from the zod schemas and asserts the record supplies exactly those, and a type
test that asserts the projection and the block are mutually assignable.

## The marks that die with the record

The ten mark leaves are gone from every block schema. Each now reads from the winning attempt of the
fact it marked, through the readers in `packages/contracts/src/inference/capability/reads.ts`:

| Mark | Carrier: the winning attempt of | Reader |
| - | - | - |
| `maxTokensEstimated`, `maxTokensDeclared` | `output > maxTokens`: outcome `estimated`, source `declared` | `outputLimitSource` |
| `windowEstimated`, `windowDeclared` | `context > window`, the same way | `contextLimitSource`; `isWindowGuessed` for the `windowGuessed` refusal and the preview |
| `inputDerived` | `context > maxInputTokens`: an `input-limit` derivation, only for a row whose `derive` names it | the row's derivation source |
| `modalitiesEstimated` | each `input` member's own fact | the image switch, guessed limits |
| `turnsEstimated` | each `turns` cell's own fact | `isTurnEstimated` |
| embedding `windowEstimated`, `dimsEstimated` | `maxInputTokens`, `dims` | the client rows, the target sync's `assumed` |
| rerank `windowEstimated` | `maxInputTokens`, kept a guess when `rerank-min-window` raises one | the client row |

The passes went the same way: `withInputLimit` is the `input-limit` derivation inside the fold, its own
attempt, never a pass after it; `withDeclaredLimits` is the `declared` tier's attempt; `withTurnsProvenance`
is the per-cell facts. A preset window that replaces a guessed or settable one is a `preset-window`
attempt from `windowForPreset`. A stored mark key reads
as no key: the generation schema and the stored embedding and rerank read strip it, and no migration rewrites the bytes. Neither
`withDeclaredNoTools` nor the family floor survives: the fold clears a declared `tools: null`, and the curated
Claude row states what the floor added.

## The five closed questions

- **A router-upstream pin** — no connection exposes one and the plan adds none (decision 2). Forcing an
  upstream is the router's configuration; a stored pin would lie the moment it re-routes.
- **Effort freezing to protect a cache prefix** — not done; effort is a request parameter that never
  enters the prompt. The replay mode is the fact that can move a prefix, and it is the planner's.
- **`n` and logprobs** — not carried until a surface asks.
- **The string rule's home** — type law 8 in `docs/law/Spine-TypeScript-and-Patterns.md`, beside the
  variant half.
- **ADR 0015's phantom layout gate** — amended, not built: it states that no check enforces the two
  root files, names knip and the door rules as what catches the consequential case, and rules the
  `plan/` grouping exception explicitly instead of widening by analogy.

## The operator key, exactly

`tooling/src/floor/process/operator-keys.ts`: `readMainEnv()` parses the main checkout's env file,
`operatorKey(name, mainEnv)` takes the value with the process env winning and an empty string counting
as absent, and `PROVIDER_KEY_NAMES_BY_PROVIDER` is the provider-to-name table. Nothing there prints a
value and neither does anything you write. Tag a case `@live`, read through the operator reader, and
skip on absence: a suite that reads `process.env` directly skips in silence in a worktree with no env
file.

**An unusable key is not an absent one.** Every operator key answers its provider, the direct OpenAI key included, so a direct-key OpenAI cell can be measured beside the OpenRouter one (`openai/gpt-6.2-sol`). `skipIf(KEY === null)` will not skip an expired key, so a live suite treats a 401 or 403 as *"key unusable"* and skips with that reason; otherwise a dead key reads as a product failure.

## Why the plan is split

A plan or law doc has a 48 KiB cap that `tooling/src/doc/lib/rules.ts` enforces, and a plan folder holds
`design.md` and the generated `tasks.md` only. `docs/plans/model-facts/design.md` holds the rulings, order
and bars. This doc holds the detail a lane reads when it touches a leaf, an axis, a measurement or a gate
row. The plan cites this file at the point of use.
