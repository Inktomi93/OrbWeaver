# Inference read 12: the chat domain's side of the seam

Reviewed at `d907c32e1e` (main moved to `991f26a5c1` during the run with board-only commits; no file in this chunk changed).

## Verdict

NOT YET. The chat pipeline answers its pre-turn route questions (do tools ride, does the prefill survive the tools) on the connection's first offered route, while the selector sends the turn on another route (D288, D68). On the OpenAI provider's `auto` connection the current GPT-6.x family has its tool calls struck on Chat Completions and carried on Responses, so every chat turn with tools withholds the whole tool set and shows `tools_unsupported`, though the route the turn is sent on carries them (P1). The same class stands down a Continue-with-tools on OpenRouter Claude Sonnet 4 that the Messages route would keep (P2). Everything else at the seam (warning translation, runner events, usage and cost provenance, abort classification, free text off the bus) holds; the rest is P3.

## Survey

- Files: the 27 files `rg -l "@orb/inference" packages/server/src/domain/chat` lists, each read in full except `verbs/turn.ts` and `verbs/read.ts` (3419 and 2020 lines), where I read every region that names an inference symbol (`turn.ts:1160-1200`, `turn.ts:1610-1650`, `read.ts:500-530`, `read.ts:1340-1480`, `read.ts:930-940`) and `assembly/shape.ts` (822 lines), read at `395-440` and `600-660` (its only inference symbol is `cacheDepthCovering`). `memory/generate/digests.ts` read at `60-180` (its inference symbols: `ProviderError`, `resolveSideGenSampling`). `contract/context.ts` read at its inference types (`QuietGenerate*`, `224-260`).
- Law read in full: `.claude/rules/chat.md`, `server.md`, `inference.md`, `docs/law/Tier-3b-Providers.md`, `docs/law/inference-door-exports-detail.md`, `docs/law/inference-model-facts-detail.md`, D68 (`docs/adr/0068-…`), D288 (`docs/adr/0288-…`).
- Prior reads 1-8 checked; nothing below repeats them.
- Callers swept with `rg` over `packages/server/src` for `carriesOfferedTools(`, `prefillFitFor(`, `attachmentVerdictOf(`, `attachableTypesOf(`, `coEmitsProseWithTools(`, `acceptsAssistantPrefill(`, `supportsManagedCompaction(`, `presetRouteOf`, `onRoute(` (19 hits, listed under F1).
- Board: `pnpm doc search` for "prefill route", "first route selector", "carriesOfferedTools", "tools unsupported responses", "gpt-6 tools chat", "cut call estimate tokens", "TurnEconomics ChatResult", "preview prefill", "mediaKindOfType": no matching item.

## Checks run

| Command | Result |
| - | - |
| `pnpm test tests/server/domain/chat/verbs/turn-teaching.suite.int.test.ts tests/server/domain/chat/engine/provider-bridge-sources.int.test.ts tests/server/domain/chat/engine/rate-limit-stamp.int.test.ts tests/server/domain/chat/engine/runner-live-status.suite.int.test.ts tests/server/domain/chat/engine/runner-event-notices.suite.int.test.ts tests/server/domain/chat/engine/core-rpg.int.test.ts` (main) | 6 files, 53 tests passed, exit 0 |
| Probe `tests/inference/route/r12-probe-prefill-route.int.test.ts` in a throwaway worktree at `d907c32e1e`, four runs | Output quoted under F1 and F2. Probe file, worktree and branch deleted. |

## Findings

### F1 [P1] A chat turn's tools are judged on the first offered route; GPT-6.x on the OpenAI `auto` connection never gets its tools

- Sites: `packages/server/src/domain/chat/engine/pipeline.ts:1223` (`attachTools` reads `carriesOfferedTools(args.connection)`), `:950` and `:1001` (tool-exchange replay gated the same way).
- Fact read: `Resolved.features` and `Resolved.capability` describe the FIRST route in row order (`packages/inference/src/contract/resolved.ts:97-102`). The selector then sends each turn on the native api's route that carries it whole (D288; `packages/inference/src/route/select.ts:77`). D68 states the design: "A value some offered route's model takes rides the turn. The route selector sends the turn to the first route that carries all it states." The pipeline already follows it for params (`pipeline.ts:868-870`), and `forcesToolRound` follows it for forced rounds (`packages/inference/src/roles/chat-rounds.ts:59-63`, "It judges the route the selector sends the round on").
- Producer: the OpenAI row lists Chat Completions first and Responses second, "so a task that needs tools has a route to reach instead of reading as 'this model cannot call tools'" (`packages/contracts/src/inference/builtin-providers.ts:238-241`). The curated row strikes Chat tools for `gpt-6-astra`, `gpt-6.1-sol`, `gpt-6.2-astra`, `gpt-6.2-sol` (`packages/inference/src/capability/sources/curated/openai.ts:589-592`).
- Probe (OpenAI provider, `auto`, production resolver through `root.services.connection.resolve`, production selector `routedChatRequest` with one tool):
  `{"model":"gpt-6.2-sol","first":"chat-completions","pipelineToolsCarried":false,"perRoute":[["chat-completions",false],["responses",true]],"sentTools":"responses","sentCarries":true}`.
- Scenario: a host on the OpenAI provider with `gpt-6.2-sol`, `auto` api, in an rpg game or with a plugin tool. `attachTools` returns `unsupported: true` (`pipeline.ts:1228-1230`), no tool rides, the room gets `tools_unsupported`, and the turn is sent on Responses, which carries tools. Expected: tools ride on Responses.
- Effect: proven at the seam's own inputs (the connection the pipeline holds and the route the selector picks); the end-to-end chat turn was not driven.
- Class (same first-route read, outside this chunk where marked): `pipeline.ts:772` and `:775` (F2), `pipeline.ts:948` (`attachmentVerdictOf`), `pipeline.ts:1333` (`coEmitsProseWithTools`, the terminal channel), `verbs/read.ts:523-524`, `:937`, `:1393` (preview and composer attachables), `packages/server/src/domain/rpg/substrate/readonly-axis.ts:52`, `rpg/tools/rounds/delivery.ts:48`, `rpg/chat-ops/flush.ts:192`, `buddy/substrate/connection.ts:29` (outside). The shared cause: the door's pre-turn predicates take one route, and no door answers "over the routes the selector may choose".

### F2 [P2] Continue-with-tools on OpenRouter Claude Sonnet 4 is stood down on the first route's fact, and the room is told the tools did it

- Site: `packages/server/src/domain/chat/engine/pipeline.ts:767-790` (`prefillVerdictOf` reads `acceptsAssistantPrefill(generationReadOf(args.connection))` and `prefillFitFor(args.connection, …)`).
- Probe (OpenRouter, `auto`, history ending on an assistant row, one tool):
  `{"model":"anthropic/claude-sonnet-4","first":"chat-completions","pipelineAccepts":true,"pipelineFitHonored":false,"perRoute":[["chat-completions",true,"refused"],["responses",true,"refused"],["anthropic-messages",true,"honored"]],"sentNoTools":"anthropic-messages","sentTools":"anthropic-messages"}`.
- Scenario: Continue on a Sonnet 4 reply in a room with tools. `prefillFitFor` on the first route (Chat Completions, `prefillWithTools: refused`, `features.ts:846`) answers not honored, so the stamp is stood down, `shapeTail` keeps the continue verb's fallback user nudge (`pipeline.ts:820-825`), and `prefill_suppressed_by_tools` reaches the room. The turn is sent on Messages, whose fold states `prefillWithTools: honored` (`features.ts:895`). Expected: the continuation is kept. Actual: the model writes a new message and the notice blames the tools. The same path stands down an authored preset tail prefill with `tail_prefill_suppressed_by_tools`.
- Effect: proven at the seam's inputs; the end-to-end Continue was not driven.

### F3 [P3] A kept stopped reply reads a completed call's unknown token count as zero

- Site: `packages/server/src/domain/chat/engine/engine.ts:396-397` (`(e?.tokensIn ?? 0) + estimate.tokensIn`). Its sibling, the cost, refuses the same sum (`engine.ts:352-353`, `unpricedCost("call-unpriced")`).
- Producer: a route whose completed call reported no usage (`TurnEconomics.tokensIn` null, `provider-bridge.ts:137`), then a Stop on the next tool depth.
- Scenario: the reply stores `tokensIn` equal to the cut call's estimate alone, `tokenProvenance: "estimated"`, so a call that happened is counted as nothing. Tier-3b §8 (caching controls): "Missing token counters remain unknown."

### F4 [P3] A memory digest batch retries every item alone after a cancel

- Site: `packages/server/src/domain/chat/memory/generate/digests.ts:118-130`. The catch keeps `ProviderError.partialItems` and re-runs each unfinished item through `summarizeAlone` for any error, the turn's cancel included.
- Scenario: a server shutdown aborts `ctx.backgroundSignal` during a digest batch. Each unfinished item is re-dispatched under the aborted signal and each failure reaches `onItemError`, which all three callers log at error. A cancel reads as N summarizer faults. The engine's own rule is that a cancel is never a fault (`engine.ts:1531-1540`).
- Effect: code confirmed, effect not probed.

### F5 [P3] A type escape on the connection port

- Site: `packages/server/src/domain/chat/verbs/runtime-inference.ts:85` (`return resolved as Resolved<"chat">;`). The port types `resolve` as returning the task-erased `ResolveOutcome` (`contract/runtime-inference.ts:66`), while the runtime's door is generic over the task (`packages/inference/src/contract/api.ts:74`).
- Fix: type `ChatConnectionOps.resolve` generic over `T extends Task` so the outcome is `ResolveOutcome<"chat">` without a cast.

### F6 [P3] A stored response-cache fact that fails its parse is read as absent

- Site: `packages/server/src/domain/chat/persistence/generation-observation.ts:197` (`responseCacheSchema.safeParse(row.responseCache).data`). A malformed stored value becomes `undefined` with no log, beside a strict `storedGenerationUsageLegSchema.parse` on the same row.
- Effect: code confirmed; no producer of a malformed value found.

### F7 [P3] Stale and misplaced comments

- `packages/server/src/domain/chat/engine/engine.ts:73-76` explains a value import "from infra" and "`#infra/providers` type-only imports"; the import below it is `@orb/inference`.
- `packages/server/src/domain/chat/engine/pipeline.ts:221-223` says the gate "drops+warns when the model can't honor" a `responseFormat`; `attachResponseFormat` (`pipeline.ts:1370-1375`) says it always rides and is refused with violations.
- Three TSDoc blocks sit above the wrong declaration, each stacked over the next function's own block: the rpg flush doc at `engine.ts:1041-1053` above `turnProse`, the managed-compaction doc at `engine.ts:1117-1136` above `resolveEffectiveCompaction`, and the empty-generation guard doc at `engine.ts:1542-1558` above `captureTurnOutcome` (its function is `assertGeneratedContent`, `engine.ts:1771`).

### F8 [P3] Missing test

No test sends a chat turn with tools or a continued row on a multi-route connection whose routes disagree. The suites run above pass with F1 and F2 present.

## Lockstep hazards

Fix kinds: (a) a type change `tsc` enforces, (b) an existing lint or depcruise rule extended, (c) a new rule, (d) only a test holds it.

| Id | Side A | Side B | What drifts | Fix |
| - | - | - | - | - |
| L1 | `packages/server/src/domain/chat/engine/pipeline.ts:772,775,950,1223,1333` and `verbs/read.ts:523-524,1393` read pre-turn route facts off `Resolved<"chat">` | `packages/inference/src/route/select.ts:77` picks the route the turn is sent on | A route added to a row, or a curated cell struck on one route, moves the turn and leaves the pipeline's gates on the old route (F1, F2). Repeats in rpg and buddy (F1 class). | (a) Give the door predicates (`carriesOfferedTools`, `prefillFitFor`, `acceptsAssistantPrefill` through a door read, `attachmentVerdictOf`, `coEmitsProseWithTools`) a parameter type that names the route set the selector chooses from, as `forcesToolRound` does, so a call with a bare first-route `Resolved` fails `tsc`. Rule candidate: it repeats in four domains. |
| L2 | `packages/server/src/domain/chat/engine/provider-bridge.ts:123-190` (`finalTurnChunk` copies `ChatResult` field by field) | `packages/inference/src/contract/chat.ts` `ChatResult` (`:877-879` and siblings) and `contract/results.ts:271-370` (`TurnEconomics`) | A new `ChatResult` field compiles and is dropped at the bridge (today `durationApiMs` and `apiErrorStatus` are not carried; the observation leg carries the first). | (a) A total `Record<keyof ChatResult, "carried" \| "observation-only" \| "dropped">` witness beside `finalTurnChunk`, as `chat-request-witness.ts` does for requests. |
| L3 | `packages/server/src/domain/chat/persistence/generation-observation.ts:365-379` (`onObservedResult` maps `ChatResult` onto a usage leg) | `provider-bridge.ts:123-190` (maps the same result onto economics) | Two hand mappings of one result into usage facts (`numTurns`→`modelCalls`, finish reasons, `generationId`). A field renamed on one side passes `tsc`. | (a) One `usageLegOf(result, source)` home both read. |
| L4 | `packages/contracts/src/chat/settings-adjusted.ts:9-26` lifts each detail key by name | `packages/contracts/src/inference/warnings.ts:207-230` (`WarningDetail`, `DETAIL_CODES`) | A detail key added for a `PROVIDER_ADJUSTMENT_KINDS` code is dropped on the bus with no error. | (a) Drive the lift from a `satisfies Record<WarningDetail, "carried" \| "withheld">` table (`message` withheld, so free text stays off the bus). |
| L5 | `packages/server/src/domain/chat/engine/engine.ts:2682-2686` (`RECORD_ONLY_WARNING_CODES`) | `engine.ts:2849-2852` (the same three codes mapped to `background_task_degraded`) | Remove a code from the set and the room gets a false `background_task_degraded`; add one to the set and the switch arm still lists it. | (a) One `as const` tuple; filter with a type predicate so `toChatWarning` takes `Exclude<WarningCode, RecordOnly>` and lists no arm for them. |
| L6 | `packages/server/src/domain/chat/verbs/resolve-media-ref.ts:231-239` (`storedMediaKind`) | `packages/inference/src/contract/chat.ts:189-197` (`mediaKindOfType`, read by `attachmentVerdictOf`) | Two mime-to-kind classifiers. An unknown stored type is `image` to chat and `null` to inference, so a withheld drop is labelled `image_dropped`. | (a) One home: forward `mediaKindOfType` through the door (or move it to `@orb/contracts/inference`) and import it; chat maps `null` to a refusal. |
| L7 | `packages/server/src/domain/chat/engine/pipeline.ts:767-790` (`prefillVerdictOf`) | `packages/server/src/domain/chat/verbs/read.ts:1393` (`assistantPrefill: acceptsAssistantPrefill(...)`) | The host's shape trace keeps a tail prefill the turn stands down beside tools. | (a) One exported verdict both call, taking the tools trait. |
| L8 | `pipeline.ts:871-873,898` (the turn's intent: `statedOnConnection(foldGenerationParams(...))`, `withPresetWindow`) | `read.ts:1363,1448-1460` and `:522` (previews read raw `promptConfig.params`) | A knob D68 strips from the turn still moves the preview's budget, role level and carry rung. | (a) One `effectiveTurnIntent(ctx, connection)` both read. |
| L9 | `engine.ts:327` (`cutCallLeg` reads `connection.providerId`) | `engine.ts:381` and `provider-bridge.ts:132` (read `connection.provider.id`) | Two spellings of the provider id on one reply's leg and variant. | (a) Read one field; drop the other from the read path. |

Enforce now (a and b): L1, L2, L3, L4, L5, L6, L7, L8, L9. Repeated hazards: L1 (four domains, rule candidate), and the hand mapping of `ChatResult` (L2, L3).

## Suspicions

- `packages/server/src/domain/chat/engine/smart-arbitrate.ts:198-203` turns every non-observation error into the visible degrade, a programming fault included; its sibling `rerank-pick.ts:95` degrades only on `ProviderError`, `DomainNoCredentialError` or a cancel. No reachable fault found.
- `persistence/generation-observation.ts:303` stamps `tokenProvenance: "measured"` over every attached leg; a prior estimated cut-call leg in `metadata.usageLegs` would read as measured. No producer path found that attaches to a stopped reply.

## Not verified

- F1 and F2 end to end through a chat turn; the probe proves the pipeline's inputs and the selector's choice, not the stored notice.
- Windows and macOS behaviour (no platform code in this chunk).
- `verbs/turn.ts`, `verbs/read.ts`, `assembly/shape.ts` and `memory/generate/digests.ts` outside the regions listed under Survey.
