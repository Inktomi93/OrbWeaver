# Inference read, chunk 4: agent-sdk, anthropic-messages, google

Verdict: GOOD TO GO for this chunk. No P1 or P2 reproduced. Five P3 findings, one cross-chunk lead for the RPG and plan reviewers, and a lockstep-hazard list. Main at `3be2b845b8`, review only, no product edit.

## Survey

- Read in full: all 43 tracked files under `packages/inference/src/backends/agent-sdk/` (24), `anthropic-messages/` (8), `google/` (11).
- Law read: `.claude/rules/inference.md` in full; `docs/law/Tier-3b-Providers.md` agent-sdk clauses (§1 items 1, 3, 4, 5, the system-prompt paragraph, §2 items 2 and 5) by targeted search; `google-gemini-api-surface.md` usage section. The other named law files (`inference-model-facts-detail.md`, `anthropic-api-surface*.md`, `model-matrix-*.md`, `ai-sdk-surface.md`) were searched for the clauses each finding touches, not read end to end.
- Reports read in full: `reports/lanes/2026-12-11-cache150-agent-sdk-cache.md`, `2026-12-11-sdk6-agent-sdk-items.md`, `2026-12-11-if11-inference-last.md`.
- Consumers followed outside the chunk: `packages/contracts/src/preset/index.ts` (env vocabulary), `packages/contracts/src/inference/wire-subset.ts`, `packages/kit/src/json-schema/lift.ts`, `packages/inference/src/plan/reasoning.ts` (agent-sdk and anthropic spellings), `plan/structured.ts`, `backends/wire/user-body.ts`, `backends/http/idle-timeout.ts`, `packages/server/src/domain/chat/engine/pipeline.ts` (terminal channel), `packages/server/src/domain/rpg/chat-ops/flush.ts`, `rpg/tools/rounds/tool-round.ts`, `packages/contracts/src/rpg/extraction.ts`, `extraction-prompt.ts`.
- Type-escape sweep: `ast-grep -p '$X as $T'` over the 43 files, ts 0, tsx 0; positive control `packages/kit/src/json-schema/lift.ts` returns 4. `rg` for `as unknown|: any|@ts-|eslint-disable|biome-ignore`: no hit.
- Name-comparison sweep: `rg` for model, provider, wire and api literal compares: one hit, `iterations.ts:41` `sameModel(...)`, which compares two model values through the identity helper, not a literal.
- Dead-export sweep: `rg -w` per export over packages, tests and tooling. Every export has a production or test importer, except three types used only in their own file (`RoutePriceOf`, `IterationUsage`, `IterationsSent`, `ReadSystemFrame`), which `knip.ts:147`/`162` `ignoreExportsUsedInFile` covers by design.

## Claims checked

| Claim | Verdict | Evidence |
| - | - | - |
| Sealed env: nothing a preset can override | CONFIRMED | `env.ts:236-246` order: host allowlist, config dir, runtime knobs then hatch, pins, credential last. Hatch (`env.ts:139-158`) skips `RESERVED_CLAUDE_ENV_KEYS` and throws on anything outside `CLAUDE_RUNTIME_ENV_KNOBS` (`contracts/src/preset/index.ts:262-274`), which names no isolation pin, credential or route. Write schema refuses the same (`preset/index.ts:276-282`); stored blobs strip on read (`:315-322`). Spawn options: `runner.ts:230-243` spreads only `gen.options` (`thinking`, `effort`), the mounted MCP/hooks fragments and `outputFormat` over `disciplineOptions`; none comes from a preset field. `child-credential.int.test.ts` passes. |
| Usage from result `usage`, never `modelUsage` | CONFIRMED | `turn-stream.ts:607-614` reads `tokensIn = input + cacheRead + cacheWrite` from the result `usage`; `modelUsage` feeds only the window, cost and web-search counts, the last two less the saved totals (`:628-636`), read before spawn (`runner.ts:473-478`). |
| `outputFormat` and terminal tools from one plan | CONFIRMED | `runner.ts:44-60` builds both from `requireStructuredPlan`; `:223` mounts `structured.plan?.tools`; `:283` folds through `structuredChatResult`. `turn-options.int.test.ts` "a terminal tool mounts the schema the structured plan sends" passes. |
| Cache markers within 4 | CONFIRMED by construction, effect live-measured by the lane | `turn-input.ts:221-239` returns a seed pin or `promptPinnedLength`, never both; `frames.ts:368-398` strips every persisted marker on load. Runtime's 2 system + last message + ours = 4, as Tier-3b §5 states. Anthropic-messages passes the tool and request markers into the one placer (`chat.ts:316-325`). |
| Tests | PASS | `pnpm test tests/inference/backends/agent-sdk tests/inference/backends/anthropic-messages tests/inference/backends/google --maxWorkers=2`: 50 files, 495 tests passed, exit 0. |

## Findings

### P3-1 Google: a grounded reply on a turn that did not think records no output tokens

- Where: `packages/inference/src/backends/google/usage.ts:52-56`.
- Law: `docs/law/google-gemini-api-surface.md:197` (`totalTokenCount` = prompt + tool-use prompt + thoughts + candidates) and `:208` (`thoughtsTokenCount` is absent when the model did not think).
- Scenario: a turn whose body carries a built-in tool through the user's own `extras` (D311), such as grounding, on a reply that did not think. `usageMetadata` is `{promptTokenCount:100, toolUsePromptTokenCount:40, candidatesTokenCount:25, totalTokenCount:165}`.
- Probe (scratch, deleted): `googleTokenUsageOf` returned `tokensOut: null`; the same reply without the tool-use prompt returned `tokensOut: 25`. Output and the cost derived from it go unrecorded, though the law makes candidates alone the output when thoughts are absent, and `total - prompt - toolPrompt` is also law-backed.
- Intent: the header and `tests/inference/backends/google/token-usage.int.test.ts:22-24` choose null when candidates are not stated; neither covers stated candidates with absent thoughts. The file's rule is stricter than the law requires.
- Fix direction: treat absent thoughts as zero when candidates is stated, or derive output as `total - prompt - toolPrompt`.

### P3-2 agent-sdk: an unliftable terminal surface reads as a quiet beat, not as a missing channel

- Where: `packages/inference/src/backends/agent-sdk/terminal-tools.ts:73-82` returns `null`; `runner.ts:260` sets `captureTerminalTools: false`; `turn-stream.ts:315` leaves `toolCalls` undefined.
- Consumer contract: `packages/server/src/domain/chat/engine/pipeline.ts:1348-1368` reads `attached && economics !== null` as `[]`; `packages/server/src/domain/rpg/chat-ops/flush.ts:149-154` lists "an unbuildable mount" among the `null` causes.
- Producer (probed): `packages/contracts/src/rpg/extraction.ts:227-232` turns the `party` item into a root `{ oneOf: branches }` when the game has two or more tracker write groups. Lifting that schema throws `JsonSchemaLiftError` ("root (tool args must be a JSON Schema object)"); the one-group control lifts. The plan leaves a non-strict tool's `oneOf` in place (`plan/structured.ts:81-96`, `wire-subset.ts` `refuse` is "reported, never removed").
- Effect: on agent-sdk a folded game with heterogeneous trackers mounts none of its seven state tools. The flush then takes `[]`, so it reports `fallbackReason: "no-terminal-calls"` (the model ignored its tools) instead of a missing channel, and pays the dedicated round every turn. State is not lost by this step: `[]` also falls back (`flush.ts:197`).
- Effect unproven end to end: no full folded-turn run on agent-sdk with two write groups.

### P3-3 Stale law: Tier-3b §1 item 3 states seed-frame facts the code and the if11 evidence contradict

- Where: `docs/law/Tier-3b-Providers.md:159`.
- "bare frames get 'No conversation found'": `frames.ts:5-8` and `reports/lanes/2026-12-11-if11-inference-last.md` "Draft 1" show the runtime's resume reads only `isSidechain`; `common → {}` survives the real-runtime suite.
- "`seedSessionId(chatId, seed, salt)`": the signature is `seedSessionId(chatId, connectionId, seed, salt)` (`frames.ts:421`). The id folds the connection, which the law omits.
- "throws loudly at boot": `verify.ts:15-18` says the first turn refuses; nothing runs at boot.

### P3-4 Stale comment: the contracts env vocabulary cites a path that does not exist

- Where: `packages/contracts/src/preset/index.ts:97-98` cites `infra/providers/backends/agent-sdk/env.ts`.
- Checked: `packages/server/src/infra/providers` does not exist; the builder is `packages/inference/src/backends/agent-sdk/env.ts`. The cite checker misses it because the path is not rooted.

### P3-5 Second home: an image extension-to-mime table

- Where: `packages/inference/src/backends/google/embed.ts:19-25` and `packages/server/src/domain/import/substrate/media.ts:10-19`.
- Both map `png|jpg|jpeg|gif|webp` to the same mimes. AGENTS.md "One home per concept." A `kit` table (beside `packages/kit/src/image-sniff/index.ts`) could serve both; the import table adds `avif` and two video kinds.

## Lockstep hazards

Each entry names what drifts, what breaks, and the mechanical fix.

| # | Sides | Drift and harm | Fix | Grade |
| - | - | - | - | - |
| L1 | `packages/kit/src/json-schema/lift.ts` liftable subset vs `packages/contracts/src/inference/wire-subset.ts:333-343` `anthropic-format` (admits `oneOf` in non-strict tools, `allOf`, `$ref`, `type` unions) | A schema the plan accepts is unliftable on agent-sdk, so the whole terminal surface goes unmounted (P3-2). Nothing ties the two vocabularies. | Run `liftJsonSchema` inside the agent-sdk plan target, or add a lift refusal to the mode row so the plan reports it before the spawn. | P3 |
| L2 | `runner.ts:144-147` and Tier-3b §5 "the runtime marks two system blocks and the last message" vs the bundled runtime | A runtime that adds a marker makes ours the fifth and the Messages API refuses every agent-sdk turn that pins. No test counts `cache_control` in a captured body. | Assert the count in `tests/inference/backends/agent-sdk/runtime-host-context.int.test.ts`, which already captures real bodies through `serveSdkWireProxy`. | P3 |
| L3 | `runner.ts:147` `{ type: EPHEMERAL }` (5 minutes) vs the runtime's own system-marker lifetime | A runtime that marks its system blocks with a shorter lifetime than ours, or ours longer, gets a 400. Comment only. | Same captured-body test as L2, asserting ours never outlives the system markers. | P3 |
| L4 | `contracts/src/preset/index.ts:154-236` `CLAUDE_CHILD_PINNED_ENV_KEYS` "named from its 0.3.306 binary" vs the runtime binary | A runtime upgrade adds a credential variable; the allowlist still keeps it out (`env.ts:35-75`), so the pin list is the second control. | Documented as a re-read on upgrade; a test that greps the binary's env reads against the pin list would make it mechanical. | P3 |
| L5 | `translate.ts:22` `COWORK_DENYLIST` vs the runtime's bundled tool set | A new bundled tool reaches the model despite `tools: []`. `checkPermissionDenials` (`turn-stream.ts:687-700`) only fires when the model calls it. | A real-runtime test that reads the init frame's tool list and asserts it holds only mounted MCP tools. | P3 |
| L6 | `runtime-plugin.ts:13` `RUNTIME_CONTEXT_KINDS` vs the runtime's attachment kind names | A renamed kind leaks host facts again. Covered by `runtime-host-context.int.test.ts` on the real runtime, so the drift is caught when that slow suite runs. | Held by the real-runtime suite. | P3 |
| L7 | `anthropic-messages/events.ts:18-48` `EVENT_TYPES`, `CONTENT_BLOCK_TYPES`, `DELTA_TYPES` vs `@ai-sdk/anthropic`'s chunk schema | An SDK that drops a type makes us forward a frame it cannot parse, failing the turn; one that adds a type is withheld and witnessed (safe). Hand lists with no type tie. | `satisfies` against the SDK's chunk union if the package exports it; otherwise a test that parses one frame of each listed type through the SDK. | P3 |
| L8 | `google/refusal.ts:27-52` `GOOGLE_FINISH_REASONS` vs Google's `FinishReason` and `BlockReason` | A new block reason the SDK maps to `other` returns an empty answer instead of a refusal. Total over the tuple, but the tuple is doc-copied. | Bind to the SDK's metadata type where it exposes the union. | P3 |
| L9 | `google/frames.ts:15` `GOOGLE_PART_KINDS` vs the SDK's `content.parts` cascade | A part kind the SDK starts modelling is still witnessed as unmodelled (noise); one it stops modelling is lost silently. | Same as L7: a per-kind SDK parse test. | P3 |
| L10 | `turn-stream.ts:7-11` "continued ... up to three times" vs the runtime's recovery limit | A comment pins a runtime number. | Drop the number or point at the runtime fact source. | P3 |
| L11 | `google/usage.ts:108` `"DOCUMENT" ? "file"` vs `modalitySchema` | The vendor word and the shared vocabulary are mapped inline. A second vendor word that needs mapping goes to the warn-free drop. | A `Record<GoogleModality, Modality>` table. | P3 |
| L12 | `Tier-3b-Providers.md:159` vs `frames.ts:421` and `verify.ts:15-18` | Law restates a signature and a timing (P3-3). | Cite the function instead of restating its arguments. | P3 |
| L13 | `contracts/src/preset/index.ts:97-98` vs `packages/inference/src/backends/agent-sdk/env.ts` | Unrooted path cite (P3-4). | Root the cite so `comment-path-citations.repo.int.test.ts` resolves it. | P3 |

Checked and held by `tsc`: `env.ts:93-110` `ISOLATION_PINS` keyed by `ClaudeIsolationPinKey`; `env.ts:126-134` knobs `satisfies Record`; `verify.ts:100-122` finish table `satisfies Record<StopReason | TerminalReason, ...>`; `verify.ts` classifiers end in `assertNever`; `wire-read.ts:183-215` system readers `satisfies Record<SystemSubtype, ...>`; `contract.ts:212-223` key sources by `everyMember`; `extras.ts` (both wires) schemas bound to the SDK option types; `refusal.ts` and `iterations.ts` schemas bound to SDK keys.

## Cross-chunk lead (not this chunk's finding)

The RPG `update_party` tool schema becomes a root `oneOf` with two or more tracker write groups (`packages/contracts/src/rpg/extraction.ts:227-232`). A tool `input_schema` without a root `type: "object"` is likely refused by the Messages API on anthropic-messages, and the anthropic-format structured fallback refuses `oneOf` outright (`.claude/rules/inference.md` "The plan refuses ... `oneOf`"). If so, a heterogeneous-tracker game on a Claude wire can neither fold nor run its fallback state round. Not reproduced: needs a live call or the RPG and plan reviewers' chunk. Board search `unliftable terminal`, `terminal tools mount`: no item.

## Suspicions, not findings

- `catalog.ts:91-103`: a failed discovery disposes the lease, then `finally` calls `interrupt()` on the closed query, which can log the teardown warning on every failure. Noise, not effect; not probed.
- `runner.ts:78-83` `chatMaxTurns` reads `req.terminalTools` while the mount reads `plan.tools`; they differ only if the plan drops a tool, which no path does today.
- A preset hatch `CLAUDE_CODE_MAX_OUTPUT_TOKENS` overrides the typed cap while the capture and record state the typed value (`runner.ts:445`, `:276`). The hatch is the documented power-user door.

## What I could not verify

- Live behaviour: no spend. The cache marker count, the runtime marker lifetime and the RPG root-`oneOf` refusal rest on code and the lanes' recorded live runs.
- The full RPG folded turn on agent-sdk with two write groups (P3-2's end-to-end effect).
- Law files read by search rather than end to end: listed in the survey.

## Board search

`pnpm doc search`: `unliftable` 0, `terminal tools mount` 0, `toolUsePromptTokenCount` 0, `seed frame bare frames` 0, `MIME_BY_EXTENSION` 0, `unliftable terminal` 0, `infra/providers` 0. No existing item for any finding.

## Commands

- `pnpm test tests/inference/backends/agent-sdk tests/inference/backends/anthropic-messages tests/inference/backends/google --maxWorkers=2`: 50 files, 495 passed.
- Scratch probes (node, scratchpad, deleted): RPG extraction lift with one and two write groups; `googleTokenUsageOf` on grounded and plain replies.
- `ast-grep` type-assertion sweep with positive control; `rg` sweeps for names, escapes and exports.
- `git status --short` on main: clean before and after.
