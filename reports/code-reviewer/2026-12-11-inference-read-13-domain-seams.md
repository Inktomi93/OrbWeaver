# Inference read 13: `@orb/inference` call sites in the server's other domains

Verdict: **NOT YET**, by one P2. A game whose actors hold different writable trackers gets no working dedicated state round on Claude. On the Messages wire, the `update_party` tool goes out with no root `type: "object"`, which the API requires. On agent-sdk, the plan refuses the extraction schema's `oneOf`. In cheap mode that loses every turn's state. In folded mode (the default) it loses every beat whose foreground makes no state call, and every host resync. Everything else is P3.

Tree: main at `d907c32e1e` when the review started. During the review, main moved to `e0e0e6228c`, which adds only board and report files (`docs/work/5294`–`5313`, `reports/`). The probes ran in my own worktree (`.claude/worktrees/review13-seams`), which has been removed together with its branch. No product file was edited.

## Scope and survey

- Files: `rg -l "@orb/inference" packages/server/src/domain --glob '!**/domain/chat/**' --glob '!**/domain/connection/**'` gives 76 files and 13,895 lines. The brief's glob form (`'!chat/**'`) matched nothing and let chat and connection through, so I used the `**/domain/...` form.
- Read in full: every file under 400 lines. That is all of them except `rpg/chat-ops/flush.ts`, `refinery/verbs/run-stage.ts`, `buddy/contract/service.ts`, `automation/engine/analysis-arm.ts`, `rpg/contract/service.ts`, `buddy/verbs/loop.ts` and `rpg/tools/rounds/structured.ts` (426 lines, read in full anyway). For the large files I read every function that touches a door value and its callers: `loop.ts` `END_EVENT`/`recordEnd`/`sparedReactions` (`:840-936`) and every `workspaceBudget` site; `run-stage.ts:540-562`; `analysis-arm.ts:560-575`; `flush.ts` (via read-4 and the tool-round callers); `resync.ts:85-130,195-300`; `distill.ts:230-301`; `score-sweep.ts:220-320`.
- Outside the chunk, followed for the lead: `packages/contracts/src/rpg/extraction.ts:150-300,361-369`, `packages/contracts/src/rpg/extraction-prompt.ts:370-427`, `packages/contracts/src/rpg/tracker.ts:214-258`, `packages/inference/src/plan/structured.ts:1-260`, `packages/inference/src/roles/chat-rounds.ts:1-80`, `packages/contracts/src/inference/wire-subset.ts:300-420,750-800`, and the installed `@ai-sdk/anthropic@4.0.115` `dist/index.js:2635` (`input_schema: tool.inputSchema`, passed raw).
- Law read in full: `.claude/rules/inference.md`, `server.md`, `rpg.md`, `plugins.md`, `embeddings.md`; `docs/law/inference-door-exports-detail.md`, `docs/law/inference-model-facts-detail.md`, `docs/law/Tier-3b-Providers.md`; `docs/adr/0364-buddy-builds-are-capped-background-jobs.md`. For D362 I searched for its limit and reaction clauses only.
- Prior reports read: all eight `2026-12-11-inference-read-*.md` (3 and 4 in full, the other six by findings). Nothing below repeats them.
- Type-escape sweep: `ast-grep run -l ts -p '$X as $T'` over the 76 files gives 12 hits. Ten are not `as const`, and four of those are `as Resolved<…>` (F4). The rest are `as const`, an empty-array seed or a key narrowing in `hatch-run.ts`. All 76 files are `.ts`; there is no `.tsx` in scope.
- Name-comparison sweep: an `rg` for wire, api, provider, model and dialect compares against a literal finds none in scope. Positive control: the same pattern hits `model !== null` compares in `stats/`.

## Checks run

- Composed-root probe (my worktree, then deleted). The real `createChatRoot` graph runs with the shipped `anthropic` provider row and `claude-opus-4-5`. A scripted fetch records each Messages body and answers 400 when a tool's `input_schema.type` is not `"object"`. That refusal comes from the Messages API reference, which types `input_schema.type` as the required literal `"object"` (fetched with `webread` from `platform.claude.com/docs/en/api/messages`, `http-markdown` tier). Two games were tested, each across `tools`/`auto`/`structured` and `cheap`/`folded`, plus one folded case whose foreground answers prose only. One game has `grit` on the user's actor only, which makes two write groups; the other has `grit` on `everyone`, which makes one. Results are in F1. 13 cases passed as probes, exit 0.
- Contracts probe (deleted): `scrubWireSchema(constrainExtractionSchema(projectJsonSchema(rpgExtractionSchema), refs), "anthropic-format")` then `scrubViolations`. One group gives `[]`. Two groups give `refused-keyword oneOf at party[*]`.
- Board search (`pnpm doc search`): `oneOf` 0, `update_party` 0, `input_schema` 0, `write groups` 0 relevant, `tracker write` 1 unrelated (3219), `root object` 0 relevant. Item 5303 (filed during this review) owns read-4's "unmountable terminal tool set" P3. F1 shows the folded mount is not where it breaks. Item 5311 owns line cites in law files, not in code comments.

## Findings

### F1 — P2 — a game with per-actor tracker differences gets no dedicated state round on Claude

**Producer.** `resolveExtractionRefs` builds one write group per distinct writable-tracker set (`packages/server/src/domain/rpg/tools/rounds/prompts.ts:285`, `packages/contracts/src/rpg/tracker.ts:221-236`). A tracker with `appliesTo: "party"`, `"npcs"` or an actor list, or a per-actor sheet grant or revoke, gives two or more groups. `constrainPartyPlane` then writes `party.items = { oneOf: branches }` (`packages/contracts/src/rpg/extraction.ts:227-232`). `buildToolRoundWireTools` lifts that item as `update_party`'s `inputSchema` (`packages/contracts/src/rpg/extraction-prompt.ts:403`), behind an `as` cast at `:392-397` that hides that `items` may have no object root.

**Where it breaks.** The structured plan scrubs a caller tool's schema but never checks its root. It also never reports a refused keyword on a non-strict tool (`packages/inference/src/plan/structured.ts:85-98`, `planCallerTool`). The Anthropic converter sends the schema as written. The Messages API requires `input_schema.type: "object"`.

**Probe results (composed root, `anthropic` provider):**

| Game | Vehicle, mode | Round's `update_party` | Outcome |
| - | - | - | - |
| two groups | `tools`, cheap | `type` absent, `oneOf` root | 400, flush `failed`: "the model call that records game state failed … input_schema.type: Field required (update_party)" |
| two groups | `auto`, cheap | same | same 400, same `failed` |
| two groups | `auto`, folded, prose-only foreground | foreground mount `type: object`; fallback round `type` absent | foreground 200; fallback 400; flush `failed` |
| two groups | any vehicle, folded, foreground calls tools | `type: object` | wrote (the folded mount uses `cacheStableExtractionRefs`, one group: `extraction.ts:361-369`) |
| two groups | `structured`, cheap | `output_config` with no `oneOf` (patch shape) | the request is valid |
| one group (control) | `tools` and `auto`, cheap | `type: object` | wrote |

Expected: a valid round body. Actual: on every listed path the request breaks the API's tool contract, and the turn's state is dropped with a failure notice. Under `auto`, a fitting fallback exists (the patch shape went out clean under `structured`), but `runToolRound` takes it only after an empty tool round, never after a failed one (`packages/server/src/domain/rpg/tools/rounds/tool-round.ts:108-125`).

**Class, from `codegraph`/`rg` callers of `buildToolRoundWireTools` and `constrainExtractionSchema`:**

1. `packages/server/src/domain/rpg/tools/rounds/tool-round.ts:75`: the dedicated round, both cheap mode and folded fallback. Probed.
2. `packages/server/src/domain/rpg/tools/rounds/resync.ts:100`: the host "resync from story" tool round, with the same live refs. Code confirmed, not probed.
3. agent-sdk (`toolCarriage: "mcp-server"`, so `carriesForcedToolRound` is false at `packages/inference/src/roles/chat-rounds.ts:27-36`): the round takes `buildRunExtraction` (`tool-round.ts:61-62`). Its schema `constrainExtractionSchema(...)` (`extraction.ts:41`) carries `oneOf` at `party[*]`, which the `anthropic-format` mode refuses (contracts probe). The plan refuses before the spawn, so every agent-sdk dedicated round and the agent-sdk resync degrade fail for such a game. The plan refusal is probed; the end-to-end agent-sdk run is unproven.
4. `packages/server/src/domain/rpg/tools/rounds/folded.ts:48`: safe, one group.
5. `packages/server/src/domain/rpg/tools/rounds/delivery.ts:179`: prices only, sends nothing.

Not verified: OpenAI and OpenRouter `function.parameters` also document an object schema. No chat-completions body was probed.

**Missing test.** No test drives a state round with two or more write groups on any wire. `trackerWriteGroups` appears in tests only as empty or single (`tests/inference/backends/anthropic-messages/chat-wire.int.test.ts:802`, the `tests/contracts/rpg/*` suites).

**Fix shape.** Two homes, both owed:

- Inference: `WIRE_SUBSETS` gains the fact that a tool's input root must be an object. `planCallerTool`/`planToolTurn` then refuse a caller tool that breaks it, loudly and before spend, the same way the payload path refuses. That follows the rule "a vendor's schema subset is a mode row".
- RPG: `update_party` keeps an object root on every wire. One way is the folded mount's flat per-game key set plus apply-time pinning. Another is a per-group branch under a property, not at the root. Then add a composed red-first case: two write groups on the `anthropic` row, cheap and folded-fallback, asserting `input_schema.type === "object"` and a written state. Add a twin for the agent-sdk extraction plan.

Separately, `runToolRound` could try the fitting structured shape after a tool round that failed on a schema refusal.

### F2 — P3 — a build-end reaction spends on the workspace model outside the workspace limit, against D364

- Site: `packages/server/src/domain/buddy/verbs/react.ts:6-8` (header: "charged to the spend ledger and never to a workspace limit") and `:41-42`. The producer is `recordEnd` at `packages/server/src/domain/buddy/verbs/loop.ts:868-878`, which passes the build's `ReactionModel` on the `replied`, `failed-checks` and `step-limit` ends.
- Law: D364, "Every model call in the workspace draws on it: each build step and each plain message turn. … The limit is checked at send and before each step."
- Effect: a build that ends at or past its limit still makes one model call for the line. Its usage goes to the ledger (`chargeSpend`), never into the session's loop entries that `workspaceBudget` sums. Nothing checks `limitStopOf` first; `memory.ts:105` does check it for the same kind of call. One short call per build end, not a loop.
- Discipline check 1: the site documents its intent, but the ledger wins. So this is a ruling conflict for the owner. Either amend D364 to exempt reaction lines, or count and gate them as `memory.ts` does. No probe; code confirmed.

### F3 — P3 — four `as Resolved<…>` casts stand in for a generic resolve

- Sites: `packages/server/src/domain/rpg/tools/rounds/round-connection.ts:67-68`, `rpg/tools/rounds/populate.ts:90`, `rpg/tools/rounds/resync.ts:275`, `imagery/verbs/image-provider-ops.ts:47`.
- Cause: the connection door's `resolve` returns the untyped `ResolveOutcome` (`packages/server/src/domain/connection/contract/service.ts:149`; mirrored at `rpg/contract/rounds.ts:49` and `imagery/contract/generation-ops.ts:14`). `ResolveOutcome<T>` is already generic (`packages/inference/src/contract/task-resolution.ts:78`), and refinery types it right (`refinery/contract/planning.ts:11`). `orb/no-unsafe-cast` does not judge a union narrowing, so nothing refuses these.
- Law: AGENTS.md "No escape hatches". Each task literal and its cast are two spellings of one fact.

### F4 — P3 — stale comments

- `packages/server/src/domain/rpg/tools/rounds/tool-round.ts:96-98` cites `tool-round.ts:20`, `:29` and `:30`. The cited lines are now `:29`, `:41` and `:42`. Code comments also must not cite line numbers (`.claude/rules/comments.md`, Budgets). Item 5311 covers law files only.
- `packages/server/src/domain/embeddings/indexer/caption.ts:29` names `roleClients.summarizerVision`, which exists nowhere (`rg` finds only this line). The header and log lines say "summarize role", but the code resolves and calls `structured` (`:93`, `:113`, `:135`).

### F5 — P3 — `"update_inventory"` is spelled three times in one file

- `packages/server/src/domain/rpg/tools/rounds/structured.ts:92,170,408`. The tool tuple lives at `packages/contracts/src/rpg/tools.ts:25`. AGENTS.md "No magic strings" and standard 8.

### F6 — P3 — two policies for a role client's single item

- `sideTurnReplyOf` (`packages/server/src/domain/buddy/substrate/side-turn.ts:29-35`) throws when a one-input call answers no item: "the role client breaking that contract".
- Eleven in-scope sites read `res.items[0]?.text ?? ""` instead: `embeddings/indexer/caption.ts:140`, `character/verbs/greeting-ops.ts:29`, `automation/verbs/runtime-ops.ts:138`, `refinery/substrate/schema-forge.ts:86`, `refinery/verbs/run-stage.ts:548`, `imagery/verbs/caption-image.ts:11`, `refinery/verbs/test-schema.ts:72`, `refinery/verbs/score-sweep.ts:326`, `discovery/verbs/distill.ts:311`, `discovery/verbs/analyze.ts:71,128` and `plugin/verbs/quiet-llm.ts:54`. Chat has two more.
- On these sites a broken contract becomes an empty greeting or caption, or a "no JSON" validation failure. AGENTS.md: "One home per concept." Effect unproven: no producer of an empty `items` was found.

## Lockstep hazards

Fix kinds: (a) a type change `tsc` enforces; (b) an existing lint or dependency rule, extended; (c) a new rule; (d) only a test can hold it.

| # | Side A | Side B | What drifts, what breaks | Fix |
| - | - | - | - | - |
| L1 | `packages/contracts/src/rpg/extraction.ts:232` (`items = { oneOf }`), lifted at `extraction-prompt.ts:392-403` behind an `as` | `packages/inference/src/plan/structured.ts:85-98` (no root check) and the vendor's tool `input_schema` contract | A tool schema root that is not an object reaches the wire. This is F1. | (a): type `ChatTool.inputSchema` and `RpgStateRoundTool.inputSchema` as an object-root schema (`{ readonly type: "object"; … }`, or a brand minted only by the projection), and drop the `as` at `extraction-prompt.ts:392`. Plus (d): the composed two-group case in F1. |
| L2 | `rpg/tools/rounds/round-connection.ts:68`, `populate.ts:90`, `resync.ts:275`, `imagery/verbs/image-provider-ops.ts:47` (`as Resolved<"chat" \| "generateImage">`) | `connection/contract/service.ts:149` `resolve(params): Promise<ResolveOutcome>` | Changing a call's `task` and leaving its cast compiles clean. A wrong-task `Resolved` flows on. | (a): `resolve: <T extends Task>(p: ResolveTaskParams & { readonly task: T }) => Promise<ResolveOutcome<T>>` at the door and its two mirrors, then delete the casts. Repeated in 4 sites: (c) as a backstop, a rule refusing `$X as Resolved<$T>` (ast-grep `$X as Resolved<$T>`). |
| L3 | `packages/server/src/domain/buddy/verbs/chat.ts:164-170`, `buddy/verbs/loop.ts:583`, and `chat/engine/pipeline.ts:1671-1678` (each hand-copies `thoughtSignature` and `openrouter`) | `ToolCallInput`, `packages/inference/src/contract/chat.ts:426-435` | A new replay field on `ToolCallInput` (a vendor signature) is stored by none of the three, so its replay is lost and the vendor refuses the next turn. | (a): export `type ToolCallReplay = Pick<ToolCallInput, …>` with its projection from the inference door. Type each stored call as `ToolCallReplay`, or a `satisfies Record<keyof ToolCallInput, "stored" \| "transient">` table beside the projection. Repeats across 3 files: rule candidate. |
| L4 | 11 `items[0]?.text ?? ""` sites (F6) | `sideTurnReplyOf`, `buddy/substrate/side-turn.ts:29` | Two answers to one contract. A role client change that returns no item is silent at 11 sites and loud at 1. | (a): one door function (for example `soleItemText(result)` in `packages/inference/src/roles/`), with each site importing it. (c): an ast-grep rule refusing `$R.items[0]?.text ?? ""`. Repeats across 8 files: rule candidate. |
| L5 | `rpg/tools/rounds/structured.ts:92,170,408` (`"update_inventory"`) | `packages/contracts/src/rpg/tools.ts:25` (the tool tuple) | A renamed tool leaves the audit's filter matching nothing, so the audit pass offers only `no_changes`. | (a): import a named constant from the tuple's home. |
| L6 | `rpg/tools/rounds/tool-round.ts:96-98` (cites code line numbers) | the cited lines | Already drifted (F4). | (b): extend item 5311's cite-test change (`tests/tooling/doc/comment-path-citations.repo.int.test.ts`) to comments under `packages/**`. Read-3 L11 is the same hazard in law, so this repeats: rule candidate. |
| L7 | `embeddings/indexer/caption.ts:29` (names a symbol in prose) | the role-client surface | A renamed or removed member leaves the comment wrong. Already drifted (F4). | (b): write it as `{@link RoleClients.resolved}`. The cite test resolves `{@link}` symbols. |
| L8 | `rpg/tools/rounds/delivery.ts:169-189` (`stateRoundRequestText` re-runs the vehicle choice to price the round) | `rpg/tools/rounds/tool-round.ts:73-91` and `resync.ts:99-120` (the sent round's vehicle choice) | Three copies of "which vehicle, which tools, which prompt". A change to how the round picks or degrades (for example F1's fallback after a refusal) makes the fit pill price a request the round no longer sends. | (a): one function that returns the round's request (vehicle, tools, prompts). `runToolRound`, resync and the pricer all consume it. |
| L9 | `rpg/tools/rounds/folded.ts:48` (one write group) | `tool-round.ts:75` and `resync.ts:100` (live groups) | The fold and the dedicated round build the same seven tools two ways, and only one shape is safe on Claude. A fix to one does not reach the other. | (a): the object-root type in L1 makes both builds answer to one shape. Plus (d): the F1 case on both paths. |
| L10 | `buddy/verbs/react.ts:6-8` (reaction outside the limit) | D364 "Every model call in the workspace draws on it" | Law and code disagree (F2). | (d): a composed case, a build ending at its limit, that asserts the ruled behaviour once the owner rules. |

**Enforce now ((a) and (b)):** L1 (object-root tool schema type), L2 (generic `resolve`), L3 (`ToolCallReplay` projection), L4 (one sole-item door), L5 (tool-name constant), L7 (`{@link}` cite), L8 (one round-request builder), L9 (falls out of L1), and L6 through 5311's cite-test extension.

**Repeated hazards, rule candidates:** L2 (4 casts, one cause), L3 (3 hand copies), L4 (11 sites in 8 files), L6 (line cites in code here and in law in read 3).

## Suspicions (not findings)

- A draft plugin's workshop test run (`js`/`run` in a workspace) might reach `llm.quiet` (`plugin/verbs/quiet-llm.ts`) on the installer's grant, outside the workspace limit. I did not trace whether a test-run guest gets the `llm` host op.
- OpenAI chat-completions and OpenRouter: `update_party` with a `oneOf` root as `function.parameters`. OpenAI documents an object schema; not probed.
- `caption.ts:151-168` treats every failure, a plan refusal included, as "retry next sweep", so a schema a route always refuses logs once per asset per sweep and spends nothing. No measured pain.

## Refuted during the read

- Read-4 P3-2's effect (now item 5303), "a folded game with heterogeneous trackers mounts none of its seven state tools" on agent-sdk: the folded mount is built from `cacheStableExtractionRefs` (`packages/contracts/src/rpg/extraction.ts:361-369`), which always gives one group, so its `update_party` keeps an object root (probe: folded foreground `update_party:object`). The break is in the dedicated and fallback rounds (F1).
- A buddy or familiar path outside the limit, apart from F2: chat is exempt by D364; soul is at hatch, outside a workspace; memory extraction is checked and counted (`buddy/verbs/memory.ts:105`); build steps are checked (`loop.ts:177,455,1195,1261,1327`).
- Side generation drifting from chat: every in-scope structured or summarize call goes through `roleClients` side-gen, `runStructuredChat`, `runChatTurn` or `toForcedToolRoundRequest`, and every posture through `resolveSideGenSampling`. No domain builds its own tool choice or sampling.

## Not verified

- The vendor's actual 400 for a root-`oneOf` `input_schema`: it rests on the Messages API reference, not a live call (no spend).
- The end-to-end agent-sdk run for F1 instance 3 (plan refusal probed only), and the resync instance 2.
- Large files read by function, not end to end: `loop.ts`, `rpg/contract/service.ts`, `buddy/contract/service.ts`, `analysis-arm.ts`, `run-stage.ts`, `flush.ts`.
- No mutation run; no typecheck, lint or depcruise (review only).

## Boardable items

1. "A game whose actors hold different trackers records state on Claude and agent-sdk" — P2, rpg plus model-facts. What: F1. Done when a composed case with two write groups on the `anthropic` row writes state in cheap mode and on the folded fallback; the agent-sdk extraction plan accepts the schema; and the inference plan refuses a non-object tool root by name, with a red case first.
2. "Buddy reaction lines follow the workspace limit or D364 says they do not" — P3, owner ruling. What: F2.
3. "Domain resolves are typed by task" — P3. What: F3 and L2.
4. "RPG and buddy seam P3s" — P3. What: F4, F5, F6 and L3–L8. Done when each "enforce now" row lands and adding a member or field to each source fails `tsc`.
