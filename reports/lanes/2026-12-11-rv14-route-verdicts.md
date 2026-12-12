# rv14: pre-turn route questions answer for the route the turn is sent on (5314)

Outcome: every per-turn verdict in the chat pipeline, the chat previews, rpg delivery and the buddy role now asks one inference door, `turnRouteOf`, which runs the production selector over a probe of the turn's needs and returns a branded `TurnRoute`. The first-route predicates left the door; an ESLint import refusal keeps the two contracts reads out of the server.

## Survey

| Item | codegraph | ast-grep (ts scanned 4319 tracked `.ts`, tsx 1129 tracked `.tsx`) |
| - | - | - |
| `carriesOfferedTools` | callers + impact (pipeline, read.ts, readonly-axis, buddy connection) | after: packages ts=1 (owner), server ts=0, tsx=0 |
| `prefillFitFor` | callers + impact (pipeline only) | after: ts=2 (compose.ts, turn-route.ts), server 0, tsx 0 |
| `attachmentVerdictOf` / `attachableTypesOf` | callers + impact (pipeline, read.ts) | after: ts=2 / 1, server 0, tsx 0 |
| `coEmitsProseWithTools` | callers (pipeline, delivery, flush) | after: ts=1 (turn-route.ts), server 0, tsx 0 |
| `acceptsAssistantPrefill` | callers (pipeline, read.ts, inference internals) | after: ts=5, all in `packages/inference` or contracts, server 0, tsx 0 |
| `turnRouteOf` (positive control) | new | server ts=6, tsx 0 |
| `runTurnPipeline`, `resolvePreviewInputs`, `hasToolWriter`, `deriveTrackersReadOnly`, `loopConnection` | explore + callers | read whole files: pipeline.ts, read.ts (edited regions plus every caller of the changed helpers), readonly-axis.ts, delivery.ts header and op, flush.ts fold reason, buddy connection.ts |

## Design (approved option c)

- `packages/inference/src/roles/turn-route.ts`: `turnRouteOf(connection, needs)` probes `selectChatRequest` with a stand-in transcript turn (user row, plus an assistant row when continuing; a stand-in tool when tools or terminal declarations are asked; the turn's params through `statedOnConnection`; prefill reasoning; response format). It maps the chosen route back by reference onto the caller's connection with `onRoute`, so the offered routes stay on it and the runner still chooses over the real request (D288 and the pin's offer warning keep working).
- Fixed point: the chosen route may not carry a need; the request then drops it, which can move the turn. The probe repeats with uncarried needs dropped until the route carries all that is left. Needs only turn off, so it ends within four probes.
- `TurnRoute` is branded (mint in `turn-route.ts`, `UNSAFE_CAST_HOMES` row in `tooling/src/eslint/unsafe-cast.ts`). Fields: `connection`, `carriesTools`, `coEmitsProse`, `toolsRide`, `terminalRides`, `prefill`, `attachable`; plus `turnAttachmentVerdict(route, mediaType)`.
- Overloads by task (`chat`, `buddy`) instead of a generic: `Resolved<T>` for a generic `T` does not narrow through `holdsTranscript`, and the alternative was a cast.
- Door: removed `carriesOfferedTools`, `prefillFitFor`, `attachmentVerdictOf`, `attachableTypesOf`; added `turnRouteOf`, `turnAttachmentVerdict` and the types. `docs/law/inference-door-exports-detail.md` rows replaced by one row. Tests read the removed symbols from their owning files; `.dependency-cruiser.ts` `TEST_CONSTANT_HOMES` gained rows for `roles/attachment-fit.ts` and `roles/chat-rounds.ts` and `prefillFitFor` on `plan/compose.ts`.
- L1: `eslint.config.ts` adds `TURN_VERDICT_RESTRICTION` to every server `no-restricted-imports` block: `acceptsAssistantPrefill` and `coEmitsProseWithTools` from `@orb/contracts/inference`. Positive control: a probe file under `packages/server/src/domain/chat/` importing `acceptsAssistantPrefill` failed `pnpm lint:eslint` with the rule's message; probe deleted.

## Sites moved

- Pipeline (`packages/server/src/domain/chat/engine/pipeline.ts`): BUILD now runs before the route question (it read only the macro registry, PRNG and logger, which are the input's). `args.connection` is `turn.connection`, so every later read is the sent route's: window and fit budget, role level, turns level, carry and cue replay, reasoning replay, system row facts, passage counter, managed compaction, the request. `prefillVerdictOf` reads `turn.prefill` and keeps its three behaviours (Continue drop, `tail_prefill_suppressed_by_tools`, `prefillHome`). `attachTools` reports unsupported on `!turn.toolsRide`; the terminal gate is `turn.terminalRides`; `toolsOk` and the replay set read `turn.carriesTools`; attachments read `turnAttachmentVerdict`. `turnCarriesTools` deleted (it used wanted tools for the prefill fit; the fit now uses riding tools, so uncarried tools no longer stand a continuation down).
- Preview (`packages/server/src/domain/chat/verbs/read.ts`): `PreviewInputs` holds the connection; `previewGatherFields` returns the turn's tools (teaching names over wired tool ops, rpg terminal tools); `shapeNextTurn` asks `previewRouteOf` with the in-chat injections it builds, and the capability, tool carriage, prefill, attachment verdict and passage counter come from that route. `fitShapedHistory` reads them off `next.route`. `previewWindowSource` deleted (capability is now always present). `getRoomInput` asks a plain turn's route for `attachable`.
- rpg: `hasToolWriter` asks a tool turn's route (`toolsRide`); new `silencesProseOnFold` asks a folded turn's route; `delivery.ts` and `flush.ts` use it.
- buddy: `loopConnection` asks a tool turn's route.

## Tests (production entry each runs)

| Test | Entry | Old-source result |
| - | - | - |
| `tests/server/domain/chat/engine/turn-route-verdicts.int.test.ts` OpenAI gpt-6.2-sol tools | `chat.send` (composed root) | red: react not offered (`expected false to be true`) |
| same file, OpenRouter Claude Continue | `chat.send` + `chat.continueTurn` | red: last row `user` |
| same file, custom split row | `chat.send` | red: sent `/chat/completions` |
| same file, window + preview | `chat.previewContextFit`, `chat.send` | red: preview ceiling 1220 (first route window) |
| same file, stored tool replay on gpt-6.2-sol | `chat.send` twice | red (turn 1 had no tools to call, so no exchange was stored) |
| `tests/server/domain/rpg/tools/rounds/delivery-route.int.test.ts` | `rpg.getTrackerView` | red: `trackersReadOnly` true; control (no route carries tools) green on both |
| `tests/server/domain/buddy/substrate/loop-connection-route.int.test.ts` | `buddy.hatch`, `buddy.chat` | red: `modelNoTools` |
| `tests/inference/roles/turn-route.int.test.ts` | `turnRouteOf` door | n/a (new door); each case carries a first-route control that disagrees |

Old-source proof: my 7 edited production files set to `HEAD` with `git show HEAD:<path> > <path>` (backed up first, restored after), then `pnpm test` on the composed files: 7 failed, 17 passed; every new case red as listed.

Clause map for `Closes: 5314`: tools on GPT-6.x auto (gpt-6.2-sol test); OpenRouter Claude Continue with tools (OpenRouter test); routes that disagree (custom split row test, door tests); first-route readers removed (survey counts above, door exports); misuse impossible (brand plus ESLint refusal, positive control above); pipeline window/role/replay/cue reads (window + replay tests); preview reads (preview ceiling test); rpg and buddy readers (rpg and buddy tests).

## Commands

- `pnpm test tests/server/domain/chat tests/server/domain/rpg tests/server/domain/buddy tests/inference/resolve tests/inference/roles tests/inference/plan tests/inference/capability tests/inference/backends/wire`: 490/502 files passed, 16 tests failed at load average about 50. Every failing file reran green alone (7 files, 22 tests), or with `--maxWorkers=1 --testTimeout=90000`, except `managed-compaction.suite` "owner cancellation", which then passed alone on my source (16/16) and passed on base source. Final rerun of the flaky files plus `turn-route-verdicts`, `tests/inference/roles` and the repointed inference suites: 31/32 files, 333/336 tests passed; the 3 failures are `memory-strikes-delete` cases timing out at 5000 ms, which passed in the `--maxWorkers=1 --testTimeout=90000` run (5 tests, 35 s). No base-source timing comparison under the same load; the orchestrator's quiet run is the verdict.
- `pnpm typecheck packages/inference/tsconfig.json packages/server/tsconfig.json tsconfig.node.json`: pass.
- `pnpm lint:eslint <changed files>`: 5 errors found and fixed; rerun on the two files clean.
- `pnpm exec biome check --write` on every changed file: clean.
- `pnpm depcruise`: first run 10 violations (tests importing internals), fixed with `TEST_CONSTANT_HOMES` rows; rerun clean, 11460 modules.
- `CT_PORT=3714 pnpm test:ct tests/client/features/chat/components/tools-on-prefill-notices.ct.tsx`: 3 passed. `CT_PORT=3715 pnpm test:ct tests/client/features/chat/components/name-in-room-notice.ct.tsx`: 3 passed. The brief named three CTs; the third, `turn-teaching.suite.int.test.ts`, is a Node suite and passed in the chat run.

## Leg 2: drafts 1 to 4 folded in

The orchestrator ruled drafts 1 to 4 the same defect as 5314. All four are fixed on top of cf638d26e8.

- Door: `TurnNeeds.forced` makes the probe send the forced tool choice (`FORCED_TOOL_CHOICE`, now exported from its one home `roles/chat-rounds.ts`). A forced state round asks the same fixed point; there is no second door.
- 1, buddy: `loopConnection` (`buddy/substrate/connection.ts`) asks `turnRouteOf` with the buddy preset's folded params (`presetFold`, `buddy/substrate/preset-intent.ts`) and returns `route.connection`. Every reader downstream then reads the tool route: the context window, `presetIntent`, `stepCarry`, `runStep`, the step record, memory and the hatch soul. `buddy/verbs/chat.ts` `runRound` reads generation and the prompt room from that round's own route (tools offered or not).
- 2, rpg pricing: `stateRoundWindowOf` (`rpg/tools/rounds/round-connection.ts`) prices a state round against the route the round goes out on: a forced tool round asks `{tools, forced}`, and an extraction round asks with its response format. `delivery.ts` `buildResolveStateRoundFit` and `resync.ts` `fitResyncPrompt` use it.
- 3, rpg params: rpg does have turn params (`resolveChatPresetParams`). `RpgStateParams {round, turn}` (`rpg/contract/params.ts`) is read once per flush by `RpgContext.resolveStateParams` (wired in `entry/compose/rpg.ts`). `hasToolWriter` asks with the round's params and `silencesProseOnFold` with the character turn's params. The probe proved that params move a verdict: on a row where chat-completions takes no effort and Responses silences prose, `{}` goes to chat-completions and `{effort: "high"}` goes to Responses. So the clause was closed by the fix, not by a ruling.
- 4, composer: `getRoomInput` (`chat/verbs/read.ts`) asks the route with the room preset's params and the tools the turn's own gather offers (the new `previewGather`, shared with the preview). Cost: each composer read now runs the preview gather. The client read is a cached query with `AVAILABILITY_STALE_MS` and invalidation (`packages/client/src/data/live-fact-reads.ts:23`), not a poll.

| Test | Entry | Old-source result (leg-1 tip production files) |
| - | - | - |
| `loop-connection-route.int.test.ts`, split row, first-route window 4000, row window 32000 | `buddy.context` (after `buddy.hatch`, `buddy.chat`) | red: window 4000 |
| `delivery-route.int.test.ts`, effort moves the fold | `rpg.getGame` | red: `path: 'folded'` |
| `delivery-route.int.test.ts`, state round priced on its sent route | `rpg.getGame` | red: overflow `{windowTokens: 1000}` |
| `turn-route-verdicts.int.test.ts`, composer offers the react route's attachments | `chat.getRoomInput` | red: `['text/plain']`, no PDF |

Old-source proof: 4 failed and 7 passed over the three files; every new case was red for its stated reason, and each control was green.

Gap: `runRound`'s per-round route has no dedicated test, because the harness's buddy chat offers no tools. The `context` test covers the loop route.

Still read from the first route, outside drafts 1 to 4 (candidates for the board):
- `carriesForcedToolRound` (`features.toolCarriage`);
- `carriesStructured`, `hasStructuredWriter` and `structuredVehicleUnavailable` (`structuredTargetOf`).

### memory-strikes-delete, one worker, default timeouts

- Base (cf638d26e8~1 source): 5/5 passed, file 12982 ms.
- Tip cf638d26e8: 5/5 passed, file 18323 ms, at load average 25 to 28.
- Verdict: the earlier failures are timeouts under load, not a regression.

### Load timeouts, three-way, one worker

Files: `core-retrieval`, `read-preview-macros` and `turn-plugin-macros`.

| Source | Failed / passed | Duration |
| - | - | - |
| Base | 6 / 10 | 107.8 s |
| Leg-1 tip | 2 / 14 | 118.2 s |
| Leg 2 | 4 / 12 | 155.4 s, load average 51 |

Every failure is a 5 s timeout, and they land on different cases in each run. Neither macro file calls `getRoomInput`, and the preview path changed by extraction only. These are inherited load timeouts; the orchestrator's quiet run is the verdict.

### Leg 2 floor

- `pnpm typecheck packages/inference/tsconfig.json packages/server/tsconfig.json tsconfig.node.json`: exit 0.
- `pnpm lint:eslint` on the 20 changed files: exit 0, clean.
- `pnpm exec biome check` on the 20 changed files: clean.
- `pnpm depcruise`: no violations (11460 modules, 77803 dependencies).
- `pnpm test` over buddy, rpg, `chat/verbs`, `chat/engine`, `inference/roles` and `inference/route`: 278/284 files and 1732 tests passed. The 7 failures were 5 s timeouts at load average about 31; see the three-way table above.
- Final focused run (`turn-route-verdicts`, `loop-connection-route`, `delivery-route`, `tests/inference/roles`): 27/27 files, 243/243 tests passed.
- CTs were not rerun in leg 2. The client and its notices did not change, and `getRoomInput`'s wire shape is the same.

## Leg 3: the class closed at the door

### Survey

- codegraph:
  - `codegraph_explore` on `carriesForcedToolRound`, `carriesStructured`, `hasStructuredWriter`, `structuredVehicleUnavailable`, `structuredTargetOf`;
  - callers on `flooredRowsOf`, `wordRowOf`, `mergesSameRole`.
- Census (below) replaced the text survey. A rg pass for the four names was the positive control: 22 hits before, 0 in `packages` after, apart from `hasStructuredWriter`, which stays as an rpg wrapper over the door.

### A1: the four predicates moved onto `turnRouteOf`

- **Door.** `TurnRoute` gains `forcedRound`, `structured` (vehicles beyond `TurnNeeds.structured.withheld`), `imageInput` and `systemRows`.
  - `TurnNeeds` gains `posture` and `structured: {format?, withheld?}`. An absent format probes with an empty object schema.
  - The types moved to `packages/inference/src/contract/turn-route.ts`, so `ForcedToolRoundInput` can demand one.
- **Side generation.** There is no sibling door: `turnRouteOf` takes a `summarize` or `structured` connection as a third overload. It re-tasks to `chat`, sets the `side-gen` posture, and selects among `sideGenReach(connection)`. That reach is the one `runSideGen` now uses, so the rule has one home in `roles/side-gen.ts`.
- **Removed exports:** `carriesForcedToolRound` and `carriesStructured`.
  - `forcedRoundConnection` stays internal.
  - `toForcedToolRoundRequest` takes `route: TurnRoute` and refuses unless `route.forcedRound`.
  - `cheapRoundTools` takes a `TurnRoute`.
  - `RoleClientsWithSignal.resolved` is generic in its task.
  - `routesOf` joined the door; its row is in `docs/law/inference-door-exports-detail.md`.
- **rpg** (`readonly-axis.ts`). New `toolRoundRoute` and `structuredRoundRoute`.
  - `hasStructuredWriter` and `structuredVehicleUnavailable` take the round's params.
  - `primaryStateRound` and `fallbackStateRound` lose their connection argument.
  - `structuredShapes` plans each shape on the route that shape's write is sent on.
  - `tool-round.ts`, `resync.ts` and `delivery.ts` gate on `toolRoundRoute(...).forcedRound` and build the round on it.
- **ADR 0301** is amended in its sentence that named `carriesStructured`.

### A2: census

Method: `/tmp/claude-1000/s/543703579903/scratchpad/rv14-census-final.ts`.
- It opens one world with `NativeWorld.open` and batches `getSymbolAtLocation`, `getTypeAtLocation` and `typeToString`.
- It keeps every call whose callee is declared in `packages/inference/src` or `packages/contracts/src` and whose arguments have a `Resolved`, `OfferedRoute` or chat-request type, or whose name is `generationOf`, `generationReadOf`, `structuredTargetOf`, `onRoute`, `presetRouteOf`, `carries*`, `has*`, `accepts*`, `coEmits*` or `attach*`.
- It also keeps every `.features`, `.capability`, `.routes`, `.unpinnedRoutes` and `.route` read (dot or string element access) on a receiver of those types.

Scope:
- server world: scanned=2337 files, 61849 calls; 558 kept calls (server and inference) and 185 member reads.
- inference world: scanned=289 files, 8977 calls; 473 kept calls and 159 reads. It covers the same inference file set as the server world.

Limit: a destructured read (`const { features } = conn`) is not in the member-read set.

Verdicts, server:

| Site | Verdict |
| - | - |
| `rpg/tools/rounds/tool-round.ts:61`, `resync.ts:292`, `delivery.ts:119` (`carriesForcedToolRound`) | moved, leg 3: `toolRoundRoute(...).forcedRound` |
| `rpg/substrate/readonly-axis.ts:122` (`carriesStructured`, through `hasStructuredWriter`, `structuredVehicleUnavailable`, `populate.ts:99`) | moved, leg 3: `structuredRoundRoute(...).structured` |
| `rpg/tools/rounds/structured.ts:249` (`planStructuredFor(conn)`) | moved, leg 3: per-shape route |
| `rpg/tools/rounds/prompts.ts:175` (`conn.features.toolInputExamples`) | moved, leg 3: takes the `TurnRoute` |
| `chat/verbs/runtime-inference.ts:39` (summarize window) | moved, leg 3: side-gen door |
| `chat/verbs/runtime-inference.ts:66,71` (arbiter gate and window) | moved, leg 3: side-gen door |
| `refinery/verbs/schema-plan.ts:37-39` (`generationReadOf`, `resolveChat`, `structuredFitFor`) | moved, leg 3: side-gen door with the draft's format |
| `embeddings/indexer/caption.ts:84` (`acceptsImageInput`) | moved, leg 3: `imageInput` of the analysis item's route |
| `connection/verbs/bindings.ts:204` (buddy window guess) | moved, leg 3: judged on every offered route, because a binding write has no buddy preset to ask the door with |
| `chat/substrate/cue-replay.ts:27` (system-row predicates) | moved to `TurnRoute.systemRows`. Same route as leg 1 (refactor), so the restriction can refuse the predicates. |
| `buddy/verbs/chat.ts` `runRound` size | **open**: the round's window comes from its own route, but `round.size` was clamped on the loop route, so a tool-less round on a smaller-window route can be sized past that window. A fix (`contextSizeOf(read, round.size)`) was written and reverted, because no test could fail on it (A4). |
| `chat/engine/pipeline.ts` 347, 359, 932, 933, 957, 998, 1005, 1169, 1383, 1422; `chat/verbs/read.ts:556` | moved, leg 1: `args.connection` is `turn.connection`; the preview reads `previewRouteOf` |
| `buddy/persistence/settings.ts:34`, `buddy/verbs/chat.ts:112,115`, `buddy/verbs/loop.ts:224,539,607`, `rpg/tools/rounds/round-connection.ts:58` | moved, leg 2 |
| `imagery/verbs/edit-image.ts:56`, `generate-picture.ts:73`, `image-provider-ops.ts:47` | independent: `generateImage` runs no route selection. `selectChatRequest`'s only callers are the executor's `runChatTurn`, side-gen, `turn-route.ts` and `chat-rounds.ts`. |
| `embeddings/verbs/runtime-connection.ts`, `connection/substrate/embed-space.ts`, `admin/verbs/card-embed.ts`, `runtime-inference.ts:46,49,111` | independent: embed, imageEmbed and rerank send on the addressed route; no selector |
| `chat/engine/engine.ts:1219,1301,1415` (managed compaction, pre-turn fit) | independent: only `agent-sdk` declares `managesCompaction` (`packages/contracts/src/inference/wires.ts:178`), a session wire. The selector only chooses among transcript routes, and `sentRouteOf` returns a session connection as resolved, so a turn that compacts is never moved. |
| `engine.ts:1667`, `buddy/substrate/preset-intent.ts:26`, `connection/verbs/resolve.ts:103` (`statedOnConnection`) | independent: reads every offered route by construction |
| `chat/verbs/quiet-generate.ts:85`, `rpg/tools/rounds/round-connection.ts:87`, `pipeline.ts:900` (`withPresetWindow`) | independent: windows every offered route |
| `connection/verbs/resolve.ts:79,88,89,92,97` (preset preview) | independent: `presetRouteOf` and `presetCarriageOf` are the per-route readout |
| `entry/boot/local-light-prefetch.ts:50,109` | independent: local-light is an in-process single route |
| `connection/substrate/resolved-view.ts:12,14` | independent: the client view of the connection as addressed; the preset preview carries the turn's route |
| `connection/verbs/resolve.ts:134-138` (`wordStatus`, `features.antislop` for the word-list editor) | **open**: a connection readout with no turn, read off the addressed route. Candidate for the preset preview's route. |

Verdicts, inference:

| Area | Verdict |
| - | - |
| `route/select.ts`, `plan/**` | independent: composes a candidate route the selector passes (`onRoute`) |
| `backends/**` | independent: the request's connection is the route the selector set before the send |
| `roles/executor.ts:37`, `roles/attachment-fit.ts` | independent: run after `routedChatRequest` |
| `roles/diagnostics.ts` | independent: walks every folded route |
| `roles/side-gen.ts`, `roles/role-clients.ts` | independent: each item is routed through the selector with `sideGenReach` |
| `resolve/**` | independent: the resolver folds each route and offers only those that meet the task's requirement (`resolve-task.ts:313-328`) |
| `roles/runtime-reads.ts` (token counts, cache policy, word status, proxy gate) | independent: connection readouts; the tokenizer is the model's |
| `roles/words.ts:19` (`wordRowOf(req.connection)` before `routedChatRequest` in `executor.ts:208`) | **open, fork**: word lists expand on the first route's antislop and knob facts before the route is chosen. That order exists so the selector weighs the expanded knobs (file header, D358). Default: keep, and report. |
| `buddy/verbs/loop.ts` restatement step and compaction turn | **open**: tool-less sends read the loop's tool route. The restatement is circular by design (comment at `runStep`); the compaction turn's copy is sized by the tool route's view. |

### A3: the restriction

`TURN_VERDICT_RESTRICTION` (`eslint.config.ts`) now refuses seven names in every server import block:
- `acceptsAssistantPrefill`
- `coEmitsProseWithTools`
- `acceptsImageInput`
- `bindsThinkingToPrefix`
- `acceptsTurnScopedSystem`
- `acceptsMidConversationSystem`
- `acceptsHistorySystemRows`

Planted cases:
- A probe under `packages/server/src/domain/chat/` importing all seven failed `pnpm lint:eslint` with seven `no-restricted-imports` errors, one per name.
- A probe importing `carriesForcedToolRound` and `carriesStructured` from `@orb/inference` failed `pnpm typecheck` with TS2305 twice.
- A probe passing a `Resolved<"chat">` to `toForcedToolRoundRequest({route})` and `cheapRoundTools` failed with TS2322 and TS2345.
- All probes were deleted.

Not restricted: `generationOf` and `generationReadOf`. They are route-dependent only for a chat-turn connection, and the embed, image and rerank tasks need them. The census, not a rule, holds them.

### A4: `runRound`

The chat offers tools (`buddy.registerChatTools`, `entry/compose/services.ts:1694`). Every round but the last asks for tools, which is the loop route. Only the round at `BUDDY_ROUNDS_MAX` (8) is tool-less and can move.

A composed test needs seven scripted tool-calling rounds on Responses against a real chat tool, then a tool-less eighth round on chat completions with a smaller window. A tool-less round is not reachable through the corpus provider. I tried a long-message test. It could not fail: with tools offered, every round goes to the loop route, and a planted `sentOn = round.resolved` survived it. I deleted it.

Gap: leg 2's per-round route has no red test, and the size clamp above was reverted instead of shipped unproven. The recipe is above. A new board item is proposed below.

### Tests (production entry each runs)

| Test | Entry | Red proof |
| - | - | - |
| `delivery-route.int.test.ts` "a game's structured writer is read on the route a structured write is sent on" | `rpg.getGame` | HEAD production: `canPopulate` false |
| same file, "a host resync builds its forced tool round on the route the round is sent on" | `rpg.resyncFromStory` | HEAD: no request sent (readonly refusal) |
| same file, "a structured state round is planned on the route its write is sent on" | `rpg.resyncFromStory` | HEAD: no request. Planted break (`planStructuredFor(conn)`): forced tools sent to `/chat/completions` |
| `buddy-window-every-route.int.test.ts` | `connection.setBinding` (buddy) | HEAD: the binding resolved |
| `turn-route.int.test.ts` forced round on a custom row | `turnRouteOf` | planted break (`forcedRoundConnection` on the first route): `forcedRound` false |
| same file, side generation stays on its wire | `turnRouteOf` | planted break (`EVERY_ROUTE`): `anthropic-messages` |
| `chat-rounds.int.test.ts`, `chat-less-connection.int.test.ts` | `toForcedToolRoundRequest`, `turnRouteOf` | updated to the door; the embedder case is now closed by type (`turnRouteOf` takes no embed connection) |

Composed gaps (door-level only):
- the arbiter gate, the summarize window, avatar analysis and the refinery preview.
- The resolver already offers a structured or summarize role only the routes that meet its requirement (`resolve-task.ts:313-328`). So a red needs a schema or a preset that moves the item between two carrying routes.
- Avatar analysis needs an image-asset sweep; the arbiter needs a Smart group turn.

### Leg 3 floor

- `pnpm typecheck packages/inference/tsconfig.json packages/server/tsconfig.json tsconfig.node.json`: exit 0.
- `pnpm lint:eslint:changed` (56 files): exit 0. It first failed with 2 findings, both fixed: `z.strictObject` for the probe format, and `present()` in the rpg test.
- `pnpm depcruise`: first failed with `no-circular` between `contract/chat.ts` and `contract/turn-route.ts`. Fixed by moving `ForcedToolRoundInput` into `contract/turn-route.ts`. The rerun found no violations (11462 modules).
- Biome `--write` on the changed files: exit 0. Two complexity findings were fixed by extracting `previewFit` (schema-plan) and `structuredNeedOf` (pipeline).
- `pnpm test` over rpg, buddy, `chat/engine`, `chat/verbs`, refinery, embeddings, connection, `inference/roles` and `inference/route`: 363/369 files and 2083/2097 tests passed.
  - The 11 failures, in 5 files (core-retrieval, display-scripts, read-preview-macros, turn-plugin-macros, turn-rpg-teaching), were 5-15 s timeouts at load average 33.
  - Three of those files were rerun at one worker, alternating HEAD and leg-3 production. HEAD failed with 4 and then 1 timeouts; leg 3 passed, then failed once.
  - So the failures are inherited and caused by load.
- After the clamp revert, `pnpm test` ran over `tests/inference/roles`, `delivery-route`, `buddy-window-every-route` and `tests/server/domain/buddy`: 95/97 files and 854/856 tests passed.
  - The 2 failures were 5 s timeouts, in `buddy/persistence/purge` and `buddy/verbs/loop`.
  - Rerun at one worker: 52/52 passed.
- Not run: CTs, because the read preview's wire shape is unchanged (`systemRows` is server-internal). The whole-tree checks belong to the orchestrator.

### Proposed board item

- **Title:** A familiar's last round is cut to the window of the route it is sent on.
- **What:**
  - `runRound` clamps the session size on the loop's tool route, then sends the tool-less eighth round on whatever route the selector picks.
  - The fix is one `contextSizeOf` clamp.
  - Proving it needs a composed test that drives `BUDDY_ROUNDS_MAX` scripted tool-call rounds through a real chat tool.
- **Why:** a split row whose chat-completions route has a smaller window gets an over-window request on that round.
- **Done:** the clamp lands with a red-first composed test through `buddy.chat`.

## Leg 4: review findings F1-F5, F7

### Survey

- Codegraph: not run this leg (the session was compacted mid-leg; the callers below came from `rg` and from `tsc`, which named every site once `ChatRequestBase.params` became `SentIntent`).
- `rg forcesToolRound` (packages + tests): 4 production references (chat-rounds, index, rpg `structured.ts`) and 3 test files; all moved.
- `rg chatTurnWithWords|sideGenWithWords|expandWords(`: `roles/words.ts`, `executor.ts`; `chatTurnWithWords` deleted.
- `rg "\.forcedRound"`: 5 readers (tool-round, resync, delivery, structured, chat-rounds `toForcedToolRoundRequest`); split below.
- `rg wordStatus`: one door (`word-lists.status`), one runtime read; no existing test.
- ast-grep: not run this leg.

### Merge

`git merge main` (0559084699): 7 conflicts, resolved against 93543163d1 and c0d379bad5, keeping rp16's per-entry usability judge (`isUsableToolCall`) and main's per-shape round tools; ours kept `toolRoundRoute`, the per-shape `structuredRoundRoute`, and the conn-less fallback rounds. Post-merge rpg + inference roles: 380/383, the one failure a 5 s timeout that passed alone.

### Design (approved, with the coordinator's one-read change)

- **One expansion per turn.** The pipeline mints one `WordedIntent` (`runtime.wordedIntent`, injected at compose) and hands the same value to the door's probe and to the send (`TurnRequest.sent`; `intent` stays the recorded value). The executor no longer expands chat turns; it lists the minted drops (`wordWarningsOf`). Side generations still expand once in the executor.
- **Compiler-checked.** `ChatRequestBase.params`, `TurnNeeds.params` and `ForcedToolRoundInput.params` are `SentIntent = WordedIntent | WordFreeIntent`. A `UserIntent` that may name lists fails `tsc`; the brand is a `unique symbol` only the expansion writes.
- **Every-route word row (D358).** `wordRowOf` states lists/slop when any offered route states the knob, like `statedOnConnection`. A route that cannot carry it names a `samplingKnobDropped`, so a list never leaves silently. The `plan/words.ts` header ruling is amended in place.
- **F3.** `TurnRoute` is a class with a `#facts` private field and getters; only the door constructs it; the package exports it type-only. The unsafe-cast mint and its `UNSAFE_CAST_HOMES` row are gone.
- **F4.** `forcesToolRound`/`probeForcedRound` deleted. The door now answers two facts: `forcedRound` (the round rides as a forced `tools[]` array, the build gate for tool-round, resync and delivery pricing) and `choiceForced` (the round composed on the sent route keeps the forced choice, the retry gate `toolRoundForced` in rpg `structured.ts`). A first cut that put the composed answer on `forcedRound` failed 20 rpg cases (DeepSeek thinking withdraws the choice, so the round was never built); the split fixed them.
- **F5.** `wordStatus` reads the owner's Chat-role preset (new `resolveChatRolePresetParams`, preset domain, injected at compose), adds the pane's entries as extras, mints through the same expansion, asks the door and reads each entry on the route it answers. `antislop` is the every-route row's.
- **F7.** The duplicated comment above `TURN_VERDICT_RESTRICTION` is merged into one.
- `previewFit` (refinery), the composer (`getRoomInput`), the next-turn preview, side-gen window/arbiter probes, caption and quiet-generate all mint before the door.

### Census update

- `roles/words.ts` (`wordRowOf(req.connection)` before selection): **resolved** by the one-mint design.
- `connection/verbs/resolve.ts` `wordStatus`: **resolved** (F5).
- `forcesToolRound` (chat-rounds, rpg `structured.ts`): **moved** to the door's `choiceForced`; export removed, so `tsc` refuses a new caller.

### Tests (production entry each runs)

| Finding | Test | Entry | Red on HEAD production |
| - | - | - | - |
| F1 | `tests/server/domain/chat/engine/turn-route-verdicts.int.test.ts` "a preset's word list moves the turn's window with it" | `chat.send` | yes: sent on `/chat/completions` carrying the long line fitted to Responses' window |
| F2 | same file, "never dropped silently by the route a turn is addressed to" (Responses states `logitBias: false`) | `chat.send` | yes: sent on `/responses` with the list gone and no notice |
| F3 | `tests/inference/contract/turn-route-handles.test-d.ts` (spread, literal copy, `UserIntent` as params) | `tsc` | mutant `#facts` -> public field: the literal case fails `tsc` |
| F4 | `tests/inference/plan/tools.int.test.ts`, `route-per-request`, `anthropic-forced-choice` via `forcedRoundOn` (door `choiceForced`); rpg `deepseek-state-round` covers `forcedRound` true with `choiceForced` false | door / `chat.generate` | the split was proven by the 20 rpg reds of the unsplit cut |
| F5 | `tests/server/domain/connection/verbs/word-status-route.int.test.ts` | `wordLists.status` (tRPC) | yes: `not-taken` read off the first route |

HEAD proofs swapped every changed production file to HEAD from a `git archive` tarball, kept the new tests, ran, and restored from a backup tarball (diff stat compared before and after).

### Residuals

- A Responses route on an own server whose capability states `logitBias: true` cannot spell it (`knobRides` false; found while building F5). The status pane, `wordRowOf` and `wordStatusOf` read the capability, so they can call such an entry taken where the wire drops it (the drop is still named at send). Proposed board item below.
- Previews with no room mint without the turn's speaker names: composer `getRoomInput`, the rpg fold check, side-gen window/arbiter probes, caption, refinery preview, and the status pane. Only the slop list's name allowance can differ.
- Side-gen probes are separate calls from their sends, so a side-gen's lists are read twice (once per probe, once per send).
- The status pane asks the door without tools; a room that offers tools may send elsewhere.
- `logit_bias: {}` rides when every phrase is untokenized (pre-existing; the drop is named).
- `tests/server/domain/chat/persistence/commit-fence-races.int.test.ts` "a physical provider error named AbortError..." fails on HEAD production too (inherited, not this leg).

### Proposed board item

- **Title:** Word bias reads the route's spelling, not only its capability.
- **What:** `wordRowOf`/`wordStatusOf` trust `sampling.logitBias` while an own-server Responses route never spells it (`knobRides`); read the spelling the composer uses.
- **Why:** the status pane and the word row can call a bias taken on a route that drops it.
- **Done:** a composed `wordLists.status` case on a Responses-only row whose capability states bias reads `not-taken`, red first.

### Leg 4 floor

- `pnpm typecheck packages/inference/tsconfig.json packages/server/tsconfig.json tsconfig.node.json`: exit 0.
- `pnpm exec biome check --write` on the 103 changed and new files: exit 0.
- `pnpm lint:eslint:changed` (127 files): first run 4 errors, all fixed: an inline union alias in `contract/words.ts` (now a tuple), the spread in the type test (a reasoned line suppression: the spread is the forgery under test), and 2 `orb/derived-port-member` on `search-discovery.ts` (`roleClientsFor` and `wordedIntent` now derive from `EmbeddingsAssemblyContext`). The file was then rerun on its own: exit 0. The whole changed set was not rerun after that one-file fix.
- `pnpm depcruise`: no violations (11478 modules).
- `pnpm test` over the inference roles, route, plan, capability, catalog, openai-compat and wire-witness suites, and the server connection, preset, word-lists, refinery, embeddings, buddy, `chat/engine`, `chat/verbs` and rpg suites: 512/517 files and 3338/3345 tests passed.
  - 4 failures. At one worker, side-gen, save-pass-retrieval and send-refusal-reason passed; they were timeouts under load.
  - `turn-fault-outcome` "a physical caller cancellation" polls 1 s for the SDK child. Timed on both trees, the child arrived at 860 and 1673 ms on HEAD and at 2076 and 545 ms on leg 4. The 1 s poll is a flake on both trees, not a regression.
- An earlier run (before the `choiceForced` split) also failed `commit-fence-races` "AbortError remains a fault". That case fails on HEAD production too, so it is inherited.
- Red proofs on HEAD production: F1, F2 and F5 are in the tests table above. F3 was proven by mutation.
- Not run: CTs (no rendered shape changed; the status pane's wire shape is unchanged), and the whole-tree checks, which belong to the orchestrator.



## Leg 5: N1, N2, side-gen one read, the forced probe's tools

### Survey

- Post-compaction this leg surveyed with `rg` reads of each call site and whole-file reads of the edited files; no `codegraph_explore` / `codegraph_callers` / `codegraph_impact` calls were run in this leg (not run).
- `ast-grep` call-shape counts over `packages` and `tests` (10166 `.ts` files and 2403 `.tsx` files hold text), `-l ts` / `-l tsx`:
  - `$O.wordedIntent($$$)`: 15 ts / 0 tsx; bare `wordedIntent($$$)`: 4 ts / 0 tsx. Each one passes names or `null` now; tsc refuses a two-argument call.
  - `toolRoundRoute($$$)`: 8 ts in 6 files / 0 tsx. Only `structured.ts` reads `choiceForced`, and it now passes `tools.union`.
  - `new TurnRoute($$$)`: 1 ts (the module's own `mintTurnRoute`) / 0 tsx.
  - `$O.resolveStateDelivery($$$)` 3 ts (gather, get-game, get-tracker-view); `$O.resolveSpeakerArbiter($$$)` 1 ts (turn.ts); `$O.summarizerRoute($$$)` 1 ts (digests); `$O.summarizerContextTokens($$$)` 0 ts / 0 tsx after the rename; `$O.resolveStateParams($$$)` 1 ts (flush).

### What changed

- **Names required.** `WordedIntentOp` takes `names: readonly string[] | null`; `null` is spelled only where no room stands behind the send (buddy, quiet generate, caption, refinery schema plan, the word-status pane, nameless inference tests).
- **Composer** (`chat/verbs/read.ts` `createGetRoomInput`): assembles the room as the preview does (`buildPreviewContext`) and mints with `turnSpeakerNames(assembleContext)`.
- **rpg fold guard.** One home for the name rule: `speakerNamesFrom(characterNames, personaName)` in `chat/assembly/sampler-names.ts`; `speakerNamesOf` calls it. Chat owns the door `ResolveNextTurnSpeakerNamesOp` (typed in `@orb/contracts/chat` `rpg-ops.ts` with `NextTurnVoice` and `NEXT_TURN_PREVIEW`), built by `createNextTurnSpeakerNames` in `read.ts`, returned by `createChatService`, injected into rpg's `RpgRoundsChatOps` at `entry/compose/chat.ts`. `resolveStateDelivery` takes the voice: the gather passes its turn's voice persona (`steerIdentity.user`, the same `foreign.personas.active?.name` the turn assembles), the panel reads pass `NEXT_TURN_PREVIEW` (the persona the preview assembles).
- **rpg flush** carries the params its turn sent: `RpgTurnRuntime` gains a `Params` parameter filled from `result.request.sent`; `resolveStateParams(chatId, turn)` takes the turn's `SentIntent` and no longer mints.
- **Summarize window.** `ChatContext.summarizerContextTokens` became `summarizerRoute(funder, send: SideGenSend, signal) => SideGenRoute {contextTokens, words}`. Digests build one `SummarizeCall` (posture-folded params, names, clamped output, `words`) per pass: tier 0 in `planDigests` (after the transcript names are read), one per consolidation tier in `collectConsolidationTier`; the live path sends the plan's call, the backfill batch mints its own nameless call. `ChatInferenceDeps.resolveUtilityPresetParams` was dropped (its last reader was the old window read).
- **Arbiter.** `SmartArbitrateParams.arbiter(send)`; `boundArbiterChoice` computes the roster names once, asks `resolveSpeakerArbiter(funder, chat, {params: sampling, names}, signal)`, and the returned `structured` injects the minted `words`.
- **Side-gen one read.** `SummarizeCallOptions`/`StructuredCallOptions`/`SummarizeRequest`/`StructuredRequest` carry optional `words`; `role-clients.ts` passes it; `sideGenWithWords` takes its knobs and drops from `words` and reads no list. Wired for the arbiter, both summarize paths and the caption (`analysisSkipCause` returns the minted `words` the send carries).
- **N2.** `TurnRoute`'s constructor takes a module-private `TURN_ROUTE_KEY` symbol and throws `TypeError` otherwise; the door mints through `mintTurnRoute` (exported from `contract/turn-route.ts`, not from the package door).
- **Forced probe's tools.** Suspicion proven: a strict-tool ceiling refuses a composition the stand-in passes. `TurnNeeds.toolDefinitions` lets the probe compose the caller's tools; `toolRoundRoute(conn, params, toolDefinitions?)`; rpg `structuredShapes` passes `tools.union`.

### Tests (production entry each runs; red on HEAD a42651e164 production by tarball swap)

| Clause | Test | HEAD result |
| - | - | - |
| N1 composer | `turn-route-verdicts.int.test.ts` "the composer offers the attachments of the route the room's send goes out on with its slop list's bias" (`chat.getRoomInput`, `chat.send`) + control "a slop list whose phrases the room's names match ..." | red: `[pdf, text/plain]` included PDF |
| N1 rpg fold, persona changes the verdict | `delivery-route.int.test.ts` "a folded game's fold is judged with the names its character turn states" (`rpg.getGame`, `persona.setActivePersona`) | red: unnamed room read `tool-round` (nameless mint) |
| N1 summarize window | new `digest-route-window.int.test.ts` (`chat.forceCharacterTurn` memory build) | red: digest on chat completions carried the long reply fitted to Responses' window |
| N1 arbiter gate/window | `smart-picker.suite.int.test.ts` "a Utility pick clips the last line to the window of the route the pick is sent on" (`chat.send`, smart utility) | red: prompt carried the line's head |
| Side-gen one read | `side-gen.int.test.ts` "(8b) ... sends that expansion, not a fresh read" (`runtime.wordedIntent`, `executor.summarize`) | red: bias held the edited list's phrase |
| N2 | `turn-route.int.test.ts` "a route's own constructor refuses to mint a route outside the door" | red: no throw |
| Real tools in the forced probe | `turn-route.int.test.ts` "a forced round's choice is answered with the round's own tools, which a strict-tool ceiling can refuse" | red: `[true, true]` |

- The digest case first observed `max_tokens`; on HEAD it was 1000 too, because the send fits its own output to the route it goes out on. Rewritten to observe the block fit (the long reply left out), which HEAD fails.
- The rpg case first created the persona through the root's `personas` option, which does not make it the room's voice; it now sets it active through `persona.setActivePersona`.

### Leg 5 floor

- `pnpm typecheck packages/inference/tsconfig.json packages/server/tsconfig.json tsconfig.node.json`: exit 0 (last run after the lint fixes: `packages/server/tsconfig.json tsconfig.node.json` exit 0).
- `pnpm exec biome check --write` then `--diagnostic-level=error` on the 47 changed and new files: exit 0.
- `pnpm test` chat/memory, smart-picker, turn-route-verdicts, rpg, inference roles and route, embeddings, refinery, buddy: 194 files, 1306/1308 run; 2 failures before fixes: the rpg persona case (fixed above) and a buddy `apply-proposals` timeout (33/33 alone).
- New and changed files on the fix: 79/79 after the rpg fix (rpg file 8/8 alone).
- A later memory rerun timed out 10 cases at 6.4 s under load; the four files at `--maxWorkers=1`: 26/26.
- `pnpm test` inference plan/capability/backends/contract, chat engine and verbs, connection, entry/compose: 405 files, 2665/2678 passed. 12 failures: 11 timeouts and `share-acme` ECONNREFUSED. Rerun at one worker: 54/62, all 8 failures timeouts on a box at load 30 on 24 cores. `read-preview-macros` and `core-retrieval` then passed alone (16/16 with turn-plugin-macros' 2 timeouts).
- `turn-plugin-macros` "two plugins resolve..." sits near its load-scaled budget on both trees: interleaved A/B at one worker, fix 5378 ms (timed out at 5375) and 3826 ms (pass); HEAD 4455 and 3505 ms (both pass). Its send path does not run any code this leg changed (no game, no smart pick, no getRoomInput). Near-budget case, worth a `slow` tag; not a regression I can show.
- `turn-fault-outcome` "physical caller cancellation": the known 1 s poll flake (leg 4).
- After the lint fixes: focused rerun of turn-route, side-gen, smart-picker, chat/memory/generate, delivery-route, turn-route-verdicts: 8 files, 81/81.
- `pnpm lint:eslint:changed` (143 files): first run 2 errors, both fixed: `orb/role-data-export-surface-20` (an exported `createNextTurnSpeakerNames` in `read.ts`; now private and returned beside the verbs by `createRead`, destructured off in `service.ts`) and `@typescript-eslint/no-unsafe-type-assertion` (the forge test now uses `Reflect.construct`). Rerun: exit 0.
- `pnpm depcruise`: first run 1 violation, `chat-engine-authority-context` (`smart-arbitrate.ts` → `contract/context.ts` for `SideGenSend`); the side-gen types moved to `contract/side-gen.ts`. Rerun: no violations (11480 modules).
- Biome `--write` then `--diagnostic-level=error` on the changed set: exit 0.

### Residuals

- `createNextTurnSpeakerNames` names every character seat with a live card; the assembled turn names the characters its context holds. A muted or left seat that the assembly drops would still be named; that only removes a phrase from the slop bias, never adds one.
- F6 stays with 5343.
