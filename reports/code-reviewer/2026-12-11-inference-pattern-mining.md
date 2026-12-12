# Inference pattern mining: recurring defect classes across the bulk Sonnet reviews

Main at `bea66eeddb`. This is a read-only pass. The only file written in the repo is this report. Probe scripts and fixtures live in the session scratchpad.

## Corpus read

Every file below was read in full:

- `reports/inference-crunch/`: shard-1 to shard-8, `verified.md` and `board-drafts.json` (titles and bodies). `verified.md` is byte-identical to `reports/code-reviewer/2026-12-07-inference-crunch-verified.md` (`cmp`).
- `reports/inference-crunch-2/`: shard-1 to shard-8.
- `reports/code-reviewer/2026-12-08-crunch2-verified.md`, `-p3-a-verified.md` and `-p3-b-verified.md`, plus the three drafts files.
- `reports/inference-reasoning-audit/2026-12-08-verified.md`.
- `reports/sweep/2026-12-11-dup-*.md`: all six.
- `reports/code-reviewer/2026-12-11-sweep-train.md`.

How instances are weighted:

- An instance counts as confirmed only when a verifier marked it CONFIRMED (crunch 1 and 2), or when `2026-12-11-sweep-train.md` verified its fix clause by clause (dup sweeps).
- DOWNGRADE, NOISE and REFUTED verdicts do not count.
- Severity weights are P1 = 3, P2 = 2, P3 = 1.

Existing mechanisms checked before proposing anything:

- `eslint.config.ts`: rule list, the strict type block at :1068-1087, the route-identity blocks at :2446-2471, closed-vocabulary at :2437-2440, and blind-catch at :2746.
- The headers of `tooling/src/eslint/{closed-vocabulary,inference-tiers,inference-turn-steps,route-identity,unsafe-cast,narrowed-json,owned-table,type-keys,optional-alternatives,raw-id,role-comparison,general,module-shapes,type-forward,async}.ts`.
- `lefthook.yml` repo-integrity list (:92-109).
- The items already filed: 5244 to 5248 and 5223.

## Method

`pm-probe.cjs` (scratchpad) is a type-aware TypeScript-compiler walk using the repo's `typescript` 6.0.3. It loads `packages/inference/tsconfig.json`. It scanned 340 files under `packages/inference/src` and `packages/contracts/src/inference`, which equals `git ls-files` for those paths (340).

Checks:

| Check | What it flags |
| - | - |
| A | ternary or if/else comparing a ≥3-member string-literal union with a literal |
| A2 | if/else-if chain of ≥2 arms on one closed-union subject, no else |
| A3 | ternary mapping a closed union onto string-literal results |
| B | module-level list, Set or `Partial<Record>` typed by a closed union, listing fewer members than the union |
| C | `CONST_TUPLE[<n>]` |
| D | object literal copying ≥3 `p: src.p` fields that skips an optional target key `src` carries |
| E | index-signature value returned or assigned as a closed object type |
| G | `new ProviderError({...})` reading a held ProviderError's fields without a spread |
| H | parameter or property named `api`, `task`, `wire`, `kind`, `reason`, `field` and the like, typed `string` |
| S | `.startsWith(PREFIX)` |

Positive control: a fixture (`fx/src/a.ts`) plants the shapes for A, A2, A3, D and G, plus a `never`-sink chain and a spread re-mint that must pass. A, A2, A3, D and G each fired once on their plant, and both negatives were skipped. C's fixture name was too short for its `[A-Z0-9_]{2,}` filter. C is still proven live by its six tree hits.

## Ranked table (LINTABLE and TYPE)

Score is confirmed instances × severity weight.

| Rank | Class | Verdict | Confirmed instances (score) | Current hits | True-defect rate | Mechanism |
| - | - | - | - | - | - | - |
| 1 | Closed-union dispatch by if/else-if chain with no `never` sink | LINTABLE | 11, P2 (22) | 1 (`plan/reasoning.ts:910`) | 1/1 | New `orb/closed-union-dispatch`: an if/else-if chain with ≥2 arms comparing one subject of a ≥3-member literal union is refused unless it ends in an else that reaches `assertNever` or `satisfies never`. Message: "switch with assertNever, or a total table". |
| 2 | Hand list, Set or `Partial<Record>` over a closed union where totality was meant | TYPE | 11, P2 (22) | 39 subset lists | 0/39 (≥10 sampled; all deliberate subsets) | Law 3's keystone: `as const satisfies Record<U, V>`, or derive the tuple from its schema (`server-fact.ts:27`). A lint cannot tell an intended subset from a forgotten member. |
| 3 | Field-by-field copy drops a field its type carries (including a ProviderError re-mint) | TYPE | 11: 7 P2, 4 P3 (18) | D 1, G 0 | D 0/1; G n/a | Annotate a copy as a mapped type over the copied keys (`roles/chat-request.ts:44` `{ readonly [K in CopiedField]: … }`). Derive shapes with `extends`/`Pick`. Re-mint through `carried()`. |
| 4 | Stringly field or parameter where a closed union exists, including prose-prefix verdicts | TYPE | 10: 3 P2, 7 P3 (13) | H 26, S 16 | H ≈1/26; S 0/16 (prefix types now template-literal) | Type the field by the union (`CallApi`, `ProviderTerminalReason`, `AbandonReason`, `MetadataReader` are now in place). A name-keyed lint is noise. |
| 5 | Retry policy disagrees across producers of one error kind | TYPE | 3, P2 (6) | 0 kinds disagree where the kind fixes the answer | n/a | A `Record<ProviderErrorKind, "never" \| "always" \| "per-case">` read by the `ProviderError` constructor, so `max_output`, `aborted`, `invalid` and the other fixed-answer kinds cannot be minted with the wrong `retryable`. |

TEST classes (structural checks, not ranked above):

| Class | Confirmed | Current hits | Mechanism |
| - | - | - | - |
| Task-path sibling divergence: one task runner lacks a shared step | ≥8, P2 (sweep-train 5240 clauses) | zero cells in the matrix below, each owing an answer | A `TASK_STEP_TABLE` beside `TURN_STEP_TABLE` in `tooling/src/eslint/inference-turn-steps.ts`, read by `tests/tooling/inference-turn-steps.test.ts` |
| Stale evidence cite in capability data | ≥15 sites, P3, user-visible in the explain view; recurred across three rounds | 0 dead repo paths of 21 distinct, over 317 `cite:` fields | Extend `tests/tooling/doc/comment-path-citations.repo.int.test.ts` (already pre-push) to `evidence.cite` strings |
| Frozen identity table edited | 1, P1 (sweep-train F1) | 0 (fixed) | A pre-push repo test hashing `NARROWING_BUILD_FEATURES` |

## Class 1: closed-union dispatch with no `never` sink (LINTABLE)

Definition: a closed literal union is dispatched with an if/else-if chain or a ternary. A new member then falls silently into the last arm, or into no arm. The typescript-eslint `switch-exhaustiveness-check` is on for every source file (`eslint.config.ts:1082`), so a switch is caught. The chain is the escape.

Confirmed instances. Every one is fixed on main:

| Report id | Then | Now |
| - | - | - |
| crunch-1 shard-2:15 and 2:16 | `handleSystem`/`readSystem` if-chain | `backends/agent-sdk/turn-stream.ts:460-487` switch with `assertNever`; `wire-read.ts:248-256` reads the `SYSTEM_FRAME_READERS` table |
| crunch-1 shard-5:10 | `applyContentPart` | `backends/language-model/stream.ts:484-520` switch with `assertNever` |
| crunch-1 shard-5:12 | `applyControlPart` | `stream.ts:552-575` switch with `assertNever` |
| crunch-1 shard-5:14 | `resolvedWarningOf` | `backends/language-model/result.ts:150-172` switch, `const unmodelled: never` |
| crunch-1 shard-5:22 | `attemptsAt` | `capability/record.ts:674-687`, now `projectAttempt` |
| crunch-1 shard-4:10 | `resolveBannedPhrases` | `backends/openai-compat/tokens.ts:338` `PHRASE_VERDICTS` table |
| crunch-1 shard-8:21 | `TURN_PLANNERS` / `stampedTurns` | `plan/turns.ts:124-170`, one stamp function per mode |
| crunch-1 shard-6:12 | OpenRouter `kindOf` | `catalog/readers/openrouter.ts:163-169` `NON_CHAT_OUTPUTS` table |
| crunch-1 shard-2:19 | vehicle ternary at 7 sites | `contract/structured.ts:42` `STRUCTURED_VEHICLE_ROWS`; `anthropic-messages/chat.ts:179` reads `turn.tools.parallelOff` only |
| crunch-2 shard-1:35 | `catalogSourceOf` | `packages/contracts/src/inference/providers.ts:175-177` reads `CATALOG_READER_DEFS` |
| crunch-2 shard-2:61 | posture `=== "side-gen"` at 3 sites | `contract/chat-posture.ts:27` total posture table |

Downgraded relatives, not counted: crunch-1 shard-3:9 (`embedByKind`), 3:17 (`setField`), 5:20, and crunch-2 shard-2:65.

Current hits:

- **A2** (else-less chain): 0.
- **If/else with tail**: 1, at `packages/inference/src/plan/reasoning.ts:910-918` (`agentSdkSpelling`). This is a true latent instance. `ReasoningMode` is `none | effort | budget | adaptive` (`packages/contracts/src/inference/capability/generation.ts:17`). Arms handle `adaptive` and `budget`, and the else spells everything else, including any future mode, as `{ type: "enabled" }`. The reasoning audit's C1 shows this arm turning an `effort` model into a budget-less `enabled` that the CLI reads as adaptive. P3 latent.
- **A3** (mapping ternary): 15 hits. Of the 13 genuine mappings, about 1 is arguable (`plan/reasoning.ts:617` `traitOf`). The rest are safe defaults or settled states, for example:
  - `roles/attachment-fit.ts:48,56,68,76`: the `withheld` default is the safe side.
  - `backends/local-light/readiness.ts:77`: after `settled`, `loading` cannot occur.
  - `resolve/availability.ts:67`.
  - `capability/synthesize.ts:212`: the winner outcome is only ever stated or estimated.
- **A** (any ternary or if/else on a ≥3 union, `typeof` excluded): 78 hits, almost all narrowing predicates such as `capability.kind === "generation" ? … : undefined`.

Mechanism. The ternary is left out on purpose: precision about 1/13. The rule:

```text
orb/closed-union-dispatch (type-aware; scope packages/inference/src, packages/contracts/src/inference)
  on IfStatement that is a chain head:
    arms = the if/else-if links; subject = the operand of `subject === "lit"` / `!==` in the head
    if checker.getNonNullableType(subject) is a union of ≥3 string literals
       and ≥2 arms compare the same subject text
       and (no final else, or a final else whose block contains no assertNever / satisfies never / `: never`)
    report on the head: "dispatch on <Union> with a switch ending in assertNever, or a total table"
```

- The probe's implementation of this predicate is `pm-probe.cjs` checks A2 plus A restricted to `if/else`.
- It extends nothing existing: `orb/no-route-identity-branch` covers only the route axes in `AXES`.
- Expected false-positive shape: a chain that deliberately buckets members with a documented default. The answer there is a table, which law 3 already asks for.
- Cost: one checker type query per if-head.

Verdict: LINTABLE. It caught 11 confirmed P2s in its pre-fix form, its one live hit is real, and the false-positive shape is narrow.

## Class 2: untotal hand list over a closed union (TYPE)

Definition: a tuple, Set or `Partial<Record>` meant to cover every member of a closed union, typed so a missing member compiles.

Confirmed instances:

| Report id | Then | Now |
| - | - | - |
| crunch-1 shard-7:8 | `routeMatches` | `identity/route-key.ts:12` `MEMBER_HOLDS: { [M in keyof RouteKey]: Holds }` |
| crunch-1 shard-7:9 | `STATED_DROPS` was `Partial<Record>` | `plan/compose.ts:664` total over `WarningCode` |
| crunch-1 shard-3:10 | `DEVICE_TYPES` | (crunch-2 shard-3:47 moved this to a zod enum at the env boundary) |
| crunch-1 shard-8:13 | `built` list | `roles/backends.ts` |
| crunch-2 shard-1:36 | `SERVER_FACT_KINDS` | `packages/contracts/src/inference/server-fact.ts:27` derives the tuple from `serverFactFixSchema.options` |
| crunch-2 shard-1:38 | `bindingActorSchema` | |
| crunch-2 shard-6:35 | `SIDE_GEN_TASKS` | `contract/chat-posture.ts:44-45` task→posture table |
| crunch-2 shard-5:63 | `OWN_DROP_CODES` | |
| crunch-1 shard-2:13 and crunch-2 p3-a shard-2:77 | zod `satisfies z.ZodType<Union>` accepts a subset | |
| crunch-2 p3-b shard-7:52 | `JOINABLE_PARTS` | `plan/role-floor.ts:68` now `ReadonlySet<HistoryPartType>` |

Current hits (B): 39. Sampled all 39. Every one is a deliberate subset:

- `WEEKDAYS` in `capability/sources/curated/deepseek.ts:40`
- `ANTHROPIC_THINKING` in `plan/compose.ts:89`
- `STRICT_FORMAT_MODES` in `plan/structured.ts:44`
- `REFUSED_REQUEST_KINDS` in `roles/executor.ts:104`
- `GEMINI_KEPT_BOUNDS` in `wire-subset.ts:314`

The closest suspicion is `DROPPED_SAMPLING_CODES` (`backends/language-model/result.ts:221`), a receipt subset of drop codes that its comment explains. That is not a finding.

Verdict: TYPE. Whether a list is meant to be total is intent, and size cannot show it. The fix shape is ruled already (law 3, `.claude/rules/inference.md` "Write a total table as `as const satisfies Record<Union, V>`").

A narrow lint is possible but yields nothing today: refuse `satisfies readonly U[]` when the constant's name is U's plural (`SERVER_FACT_KINDS` / `ServerFactKind`) and it lists fewer members. It has 0 current hits, so it is not worth a rule.

## Class 3: field-by-field copy drops a field (TYPE)

Definition: a hand copy, mirror list or re-mint of a typed object that a new optional field skips silently.

Confirmed instances:

| Report id | Then | Now |
| - | - | - |
| crunch-1 shard-1:7 | provider route and row schemas | |
| crunch-1 shard-3:7 | local-light `providerFields` | |
| crunch-1 shard-7:11 | three local-light option shapes | `contract/runtime.ts:80` one `LocalLightWorkerOptions`; `:418` composes it |
| crunch-2 shard-2:68 | `countWireSchemas` | `packages/contracts/src/inference/wire-limits.ts:260-265` loops `WEIGHT_FIELDS` through `MERGE_WEIGHT` |
| crunch-2 shard-8:36 | `toArrayWireChatRequest` | `roles/chat-request.ts:36-44`, a mapped `CopiedField` annotation |
| crunch-2 p3-a shard-1:50, 2:79 | | |
| crunch-2 p3-b shard-6:68 | `DetectArgs`/`EndpointFetchArgs` | `contract/catalog.ts:17` `EndpointFetchArgs extends DetectArgs` |
| dup-shared #7 (2 sites) | `ProviderError` re-mint | `backends/http/error-classify.ts:491-501` and `backends/openai-compat/server-refusals.ts:142-143` spread `carried()` |
| sweep-train F11 / dup-anthropic-google P2-1 | Google warm dial built by hand | (5243 `modelsDialOf`) |

Current hits:

- D: 1, at `catalog/readers/anthropic.ts:134`. It is a false positive: the Anthropic list rows never carry `kind`.
- G: 0, with the control firing.

D also misses the conditional-spread copy form (`...(x !== undefined ? { x } : {})`) that crunch-2 shard-8:36 used.

Verdict: TYPE. The fix every lane converged on is a mapped-type annotation over the copied keys, which turns the omission into a `tsc` error. G alone has only 2 confirmed instances and 0 hits, so it is below the bar.

## Class 4: stringly field or parameter where a closed union exists (TYPE)

Confirmed instances:

- crunch-1 shard-4:7, 4:8, 5:26: prose-prefix verdicts parsed with `startsWith`.
- crunch-2 p3-a shard-3:64 (`abandonReason`), 3:67 (`runTask` task), 3:68 (`key: string`).
- crunch-2 p3-b shard-6:55/7:48 (`ModelCall.api`), 6:57 (`terminalReason`), 7:49 (`turnId`), 8:62 (`model: string`).

Fixed on main:

| Was | Now |
| - | - |
| `abandonReason` returning `string` | `backends/http/retry.ts:53` returns `AbandonReason` |
| `requireBackend`/`runTask` task | `backends/dispatch.ts:17,43` take `Task \| WireMethods` |
| `api: string` | `CallApi` (`backends/openai-compat/contract.ts:141`, `backends/google/contract.ts:34`, `contract/http.ts:98`) |
| `terminalReason: string` | `ProviderTerminalReason` (`contract/chat.ts:843`, `contract/errors.ts:85`) |
| verdict prefixes | template-literal types (`backends/openai-compat/raw-tap.ts:89-102`); `fieldsReadBy` takes `MetadataReader` (`backends/wire/vendor-metadata-witness.ts:129`) |
| `routerRowOf` model | `ModelId` (`resolve/reader-facts.ts:47`) |

Current hits: H 26, S 16. Sampled all of H:

- Copy-file parameters are zero-import by design: `backends/agent-sdk/turn-failure-copy.ts:10`, `backends/agent-sdk/wire-read-copy.ts:6`, `backends/dispatch-copy.ts:4` (crunch-2 p3-a shard-2:87, NOISE).
- Most hits are prose `reason: string`.
- `backends/http/rate-limit-headers.ts:85` `field: string` stays (crunch-2 p3-a shard-3:65, NOISE).
- `backends/http/provider-log.ts:60` `wire: string` is a crunch-1 shard-3:16 DOWNGRADE.

That puts H at about 1 in 26 at best. S is now 0/16: the prefixes are typed.

Verdict: TYPE. A name-keyed lint is noise. The precise lint (a parameter typed `string` whose every caller passes a closed-union value) needs a whole-program pass, which is `pnpm unwired`'s territory, not a lint.

## Class 5: retry policy disagrees across producers (TYPE)

Confirmed instances (dup sweeps, fixed through the 5242 train):

- `max_output` retryable on agent-sdk and not elsewhere (dup-shared #9 and dup-agentsdk #2). Now `retryable: false` at `backends/agent-sdk/verify.ts:56`.
- An unclassified error was retryable `server` on agent-sdk (dup-agentsdk #3). Now gated to exit failures at `backends/agent-sdk/execution.ts:183`.
- Empty image reply retried on openai-compat and not on Google (dup-anthropic-google #6 and dup-shared P3-14). Now `false` at `backends/openai-compat/images.ts:205`.

Current tally of the literal `kind: "X", retryable: B` pairs (rg over `packages/inference/src`):

- Fixed-answer kinds hold one value: aborted (19 false), invalid (103 false), auth_failed, billing, context_overflow, forbidden, max_output, refused and uncomposable (all false), and truncated (5 true).
- Only server (23 true, 16 false), rate_limit (3 true, 1 false) and model_unavailable (1 true, 2 false) vary, which is per-case by nature.

Verdict: TYPE. A per-kind policy table read by the constructor closes the fixed-answer kinds. Low count, P2.

## TEST classes

### Task-path sibling divergence

Definition: one non-chat runner (rerank, embed, image embed, images, tokenize, local-light) lacks a step its siblings take. This is the most-reported P2 family of the dup sweeps (openai-compat #1, #3, #6, #9 and #10; shared-homes #2, #4, #5 and #6; agentsdk-locallight #9 and #10). Sweep-train verified the 5240 fix clause by clause, and its F6 and F11 were the leftovers.

`tooling/src/eslint/inference-turn-steps.ts` already solves this shape for the five chat runners. It has a `TURN_STEPS` × `TURN_RUNNER_FILES` table typed `Record<TurnRunner, Record<TurnStep, Runs | Skips>>`, and `tests/tooling/inference-turn-steps.test.ts` reads each file.

The current matrix (rg counts per file) is the table a `TASK_STEP_TABLE` would pin:

| file | deadline | providerErrorOf | readSuccessBody | task headers | clamp | measured cost |
| - | - | - | - | - | - | - |
| `openai-compat/embed.ts` | 2 | 2 | 0 (SDK path) | 0 (SDK path) | 3 | 4 |
| `openai-compat/image-embed.ts` | 2 | 3 | 0 | 2 | 2 | 4 |
| `openai-compat/rerank.ts` | 2 | 2 | 0 | 2 | 2 | 4 |
| `openai-compat/images.ts` | 2 | 2 | 2 | 2 | 0 | 3 |
| `openai-compat/tokens.ts` | 2 | 0 | 0 | 0 | 0 | 0 |
| `google/embed.ts` | 2 | 3 | 0 | 0 | 2 | 2 |
| `google/images.ts` | 2 | 2 | 0 | 0 | 0 | 2 |
| `local-light/tasks.ts` | 0 | 0 | 0 | 0 | 0 | 0 |

Every zero cell owes a run or a written skip. Some skips are already ruled sound. For example, sweep-train judged local-light's missing deadline a sound refusal (a native call cannot be interrupted). Others are unanswered, such as `tokens.ts` with no `providerErrorOf`.

Verdict: TEST, extending an existing tool. Cost is one table and one loop in an existing test.

### Stale evidence cite in capability data

Confirmed sites:

- crunch-1 shard-5 and shard-6 P3 cite lists.
- crunch-2 p3-b shard-5:88 and 6:64, about 15 sites, CONFIRMED. Fixed in `0e20135de6` (2026-12-09).
- The 12-11 capability sweep still found heading and probe-id gaps after that fix.

The cites render in the explain view (`connection-explain.tsx`, per p3-b). `comment-path-citations.repo.int.test.ts` resolves comments only: `rg evidence` over it finds nothing.

Current state: 317 `cite:` fields hold 21 distinct repo-style paths, and 0 are dead. Four extractor matches were vendor-URL fragments (`developers.openai.com/.../prompt-caching.md`, `huggingface.co/.../docs/tool_call_guidance.md`). That is the false-positive shape a resolver must skip: anchor on a repo root, never after a host.

Verdict: TEST. Run the existing cite grammar (`tooling/src/eslint/cites.ts`) over each curated or measured row's `evidence.cite`. The test is already in the pre-push integrity set (`lefthook.yml:96`).

### Frozen identity table edited (P1)

sweep-train F1: a key sweep added `verbosityField: false` to `NARROWING_BUILD_FEATURES` (`packages/server/src/primitives/embedding-generation/legacy-features.ts:9`). Its header says the table is a minting build's output and never derived from the code under test. The edit made every stored library read as re-index-required. Fixed: `grep -c verbosityField` is 0.

The behavioural suites (`identity.int.test.ts`, `narrowed-identity.int.test.ts`) did catch it, but only when someone ran them. The lane's own floor did not.

Verdict: TEST. A small repo test that hashes the frozen literal (and any table whose header declares it frozen), placed in the pre-push integrity set. Its false-positive shape is the inverse trap sweep-train F14 shows: a golden hash over content that is meant to change. So hash only tables the header declares frozen.

## NOT MECHANIZABLE (with evidence)

- **Invented silent defaults (`?? literal`, `?? 0`, a fill value).** Confirmed: crunch-1 shard-3:11; crunch-2 shard-3:47, 4:91, 8:38; p3-a 2:86, 3:87, 4:69; p3-b 5:70, 6:39, 7:56, 7:57, 7:58. These are about 12, mostly P3. `??` is pervasive, and the verifiers ruled many index fallbacks NOISE because `noUncheckedIndexedAccess` forces them (crunch-2 p3-a shard-1:46, 3:88, 4:75 and 4:76). The closed-literal part (`?? "openai-compatible"` and the like) falls under 5247 (extra instances below). The rest is judgment.
- **Coincidental equal literals and small helpers.** Raw P3 duplication findings were NOISE 75 of 134 (p3-a) and 92 of 131 (p3-b). The recurring reason is "two facts that share a spelling" (p3-a 1:58, 1:61, 1:62, 1:69; p3-b 5:71, 5:86). A clone detector would flag exactly those.
- **Chat or UI vocabulary inside inference.** Confirmed: crunch-2 shard-2:64 scene stand-ins, 4:119 client labels in refusal copy, p3-b 7:67 and 8:51 `speakerNames`, 7:68 `view-builder`. Current tree: 0 `›` breadcrumbs, and 1 "scene" word, which is in a cite. Deciding which words belong to chat is a boundary judgment against `docs/law/inference-model-facts-detail.md`.
- **Per-wire behavioural drift and vendor semantics.** Examples: verbosity moving a Google turn (sweep-train F7 and F8), `errorSpellings` read on one route (dup-anthropic-google #8), `systemMinTokens` per wire, OpenRouter Claude 4.6 `max` downgraded to `xhigh` (reasoning audit C1), codex and o3-pro effort rows (C5). Each needs a live probe or a vendor-doc read, so no static check settles it.
- **Two homes for one fact** (runtime-missing predicate: crunch-1 shard-8:25, p3-b 8:69, dup-plan P3-6). Without a declared owner this is judgment. The one cheap sub-case, a wire-name branch in contracts, is already mechanized (next section).

## Already mechanized since the reviews

Crunch-2 shard-1:32, 1:33 and 1:34 were wire-name branches in contracts (3 confirmed, P2). `orb/no-route-identity-branch` now runs on `packages/contracts/src/inference/**` (`eslint.config.ts:2462-2466`). `rg 'wire === "|wire !== "'` over `packages/contracts/src/inference` finds 0. The sites read `WIRE_DEFS[...].takesDialect` / `.runtime` (`provider-schema.ts:80,126`, `providers.ts:260`). This rests on reading the config; no plant was run, because main is shared.

## Left out (fewer than 3 confirmed, no P1)

| Class | Confirmed | Downgraded relatives | Current state |
| - | - | - | - |
| Positional tuple index (`CONST[0]`) | crunch-1 shard-3:18, crunch-2 shard-5:67 | 3 | 6 hits, all guarded by `satisfies` (`cache-policy.ts:31-45`, `connection.ts:107-115`); 0/6 |
| Index-signature laundering | crunch-2 shard-8:35 (probed), crunch-1 shard-2:14 | | 2 E hits; `plan/request.ts:167` is the crunch-1 shard-8:15 DOWNGRADE |
| Blind catch with a computed answer | crunch-1 shard-2:18, crunch-2 shard-8:40 | | Both fixed (`backends/agent-sdk/terminal-tools.ts:47-51`, `resolve/fact-warm.ts:149-153` narrow and rethrow). The `orb/no-blind-catch` gap (a catch with no binding whose answer is computed) is real, but only two instances |
| ProviderError re-mint without `carried()` (G alone) | 2 | | 0 hits; folded into class 3 |

## Extra instances for filed items

- 5247 (a bare literal of a closed vocabulary):
  - `resolve/fact-fold.ts:257` and `catalog/listing.ts:201` (`?? "openai-compatible"`, a `Dialect` member).
  - `backends/openai-compat/rerank.ts:218` (`?? "score-params"`, restating the contract default).
- 5244, 5245, 5246, 5248, 5223: no new instances found in this pass beyond what the corpus already lists.

## What ran

- Reads of the whole corpus listed at the top.
- `cmp` of the two crunch-1 verified files: identical.
- `node pm-probe.cjs` (with `NODE_PATH=node_modules`) runs:
  - full check set: `scanned=340`
  - A and A3: `scanned=340`
  - G: `scanned=340`
  - D: `scanned=340`
  - fixture controls: `scanned=1`, and every planted shape fired
- rg matrices: task-path steps, `kind`/`retryable` literal pairs, `?? "<literal>"` (9 sites), cite-path existence (21 paths, 0 dead).
- `git log -S resolve-model-capability` dates the cite fix to `0e20135de6`.
- No test, lint or typecheck was run, and no file was planted in the tree: main is shared, and the question is answered by the probe and the reads. No board write.
