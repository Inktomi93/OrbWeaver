# ra17: closed-vocabulary, vocabulary-literal and inline-union rules (5308, 5309, 5320 rule clause)

## Survey

- 5308: `codegraph_impact closedVocabularyRule` (49 symbols: index.ts, eslint.config.ts, tooling tests); `codegraph_explore` on CAP_REASONS, SOLE_METHOD, isPlainSampler, MODES_OF_TYPE, keptWarning, probeOf, reasoningOf.
- 5309: `codegraph_impact vocabularyLiteralRule` (48), `codegraph_impact handCopiedLabelRule` (50), `codegraph_callers exportedProductionValues`.
- 5320 rule clause: `codegraph_callers TYPE_SHAPE_RESTRICTIONS` (index.ts only).
- Whole-tree rule runs (ESLint API, only these rules on, 250-file chunks) stand in for structural scans: the rules are the search.

## Rules built (tooling/src/eslint/)

| Check | Home | Fixture red (new cases red against the prior rule) |
| - | - | - |
| Partial table, string-keyed table, else-tail vocabulary map, hand predicate, loose read | `closed-vocabulary.ts`, fixer `closed-vocabulary-fixes.ts` | 64 cases; red rounds 11, 2, 2, 2 |
| A2 key: a key judged only in a bag a vocabulary home types | `vocabulary-literal.ts` | 48 cases; 4 red against HEAD~1 |
| A2 label: a copy of a home constant, tied by the checker | `test-labels.ts` | 140 cases; 2 red |
| A3: two-member union inline in more than one file | `inline-union.ts` | 9 cases |

Checker queries used by detection and fixers: getContextualType, getTypePredicateOfSignature, isTypeAssignableTo,
getIndexInfoOfType, getSymbolAtLocation, getAliasedSymbol, resolveName. No codemod was used; the ESLint autofix is
the fixer (before, after and leave-alone fixtures in the closed-vocabulary suite). No graph build, no scan.ts.

## Counts

Initial whole tree: 4080 findings (A2 label by text 3124, of which "none" 1082). After the checker tie, the
vocabulary-map else-tail and the open-JSON skip: 438 (`ra17-all2.json`, 11034 files). Final: see the table below.

## Sites fixed

- Else-tail: all 34 sites, every package, as total tables; three snake/SCREAMING-keyed maps as exhaustive switches
  (share refusal, rate-limit status, regex row target), the house form where object keys fight `useNamingConvention`.
  None read worse as a table. Den transcript line tone now reads `NOTE_TONE`: an error line shows destructive, not warning.
- L1/L2 (35b9a77a58): `connection.features` typed `Partial<EndpointFeatures>` at its source, `EmbedIdentityFact`
  exported, `.test-d.ts` red-proven.
- Ruling 13 (3770a2e2e3): `ChatReplySlot` (contracts), `OllamaChatMessage`, `LlamaTokenizeBody`; builders retyped.
  Request top-level bodies stay open (user body keys pass through). A2 key 22 -> 0 over 561 files. No wire bug found.
- Prose slices (50776e138d): nine tables total over `ProseSlotIdUnder<Prefix>`; prefixes partition all 156 ids.
- Autofix applied tree-wide earlier (31173a7eb6) with hand reader fixes.

## Final measurement (11036 files, 363 findings, `ra17-final.json`)

| package | partial | string-table | predicate | loose-read | else-tail | A3 | A2-key | A2-label |
| - | - | - | - | - | - | - | - | - |
| client | 7 | 21 | 5 | 7 | 0 | 47 | 0 | 0 |
| contracts | 8 | 23 | 1 | 2 | 0 | 8 | 0 | 0 |
| inference | 6 | 12 | 0 | 33 | 0 | 11 | 0 | 0 |
| kit | 1 | 11 | 0 | 1 | 0 | 0 | 0 | 0 |
| plugin-toolchain | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| server | 8 | 15 | 0 | 16 | 0 | 16 | 0 | 0 |
| ui | 1 | 13 | 0 | 2 | 0 | 21 | 0 | 0 |
| workbench | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| scripts | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 3 |
| tests | 0 | 0 | 0 | 0 | 0 | 45 | 0 | 5 |
| tooling | 0 | 0 | 0 | 0 | 0 | 12 | 0 | 0 |

A3 rose nowhere: the new tables' inline value unions were renamed to their slot types (Badge tone, Button variant,
Stack align, EmbeddingTask, new `SearchReadiness` in the search contract; merge evidence: local-light-prefetch
implements `SearchModelReadiness`, whose methods return it). No A3 merges were made in tests, scripts or tooling yet.

A2-label in scripts: `measure-local-light-query.ts` copies `LOADED_MARKER_PREFIX`; importing it needs a deep import
that `providers-public-surface-only` refuses and no public door holds it. Design finding: add the prefix to a public
inference door, or accept the copy. Reverted to main's form.

## Checks

- `pnpm test:tools` closed-vocabulary 64 pass; eslint-vocabulary-literal 48 pass (4 red on the prior rule); eslint-test-authoring 140 pass.
- `pnpm test` affected: 64 files 384 pass (else-tail); 11 files 123 pass (bodies); 2 files 6 pass (prose); 5 files 35 pass (prefetch, search readiness, model-cache-kernel quiet rerun green, prose).
- `pnpm typecheck` client, ui, server, contracts, inference, kit, tooling, tsconfig.node.json: clean.
- `pnpm depcruise`: 1 violation (my script deep import), fixed; rerun clean (dc=0).
- `pnpm lint:eslint:changed` (before the last fix): 21 problems; after the fix the remaining hits in changed files are pre-existing sites listed in the table.
- `pnpm lint:eslint:parts`: not run (the tree is not at zero; the measurement above is the whole-tree count).

## Leg 2 (33ca810d15, 6ffa6258d0, 230015ee35, 25d2a80e61; merged with main twice)

Rulings applied:
- Ruling 1: closed-vocabulary skips a Partial table whose `typeof` its own file reads in a type position. The skip is
  stated in the rule header and has a pass case, which was red against HEAD.
- Ruling 2, deviation: I did not teach `keysOf` zod shapes. The rule was right: `schema.shape` carries `schemaVersion`,
  so `isUserSettingsSection` admitted a non-section. The site now iterates `USER_SETTINGS_SECTIONS`, and the
  predicate is deleted.
- Open values: `unknown`/`any`, JSON value unions and vendor namespace maps of them count as open (depth 2). An open
  table is judged only by its declared type. inline-union exempts the type arguments of
  `toEqualTypeOf`/`toMatchTypeOf`/`toExtend`/`toMatchObjectType`. The A2 label check ties only a slot that is not a
  closed literal union, which tsc checks (owner-approved).

Sites fixed in my packages:
- Partial tables made total with null rows:
  - `BUILTIN_IMAGE_BASE_URLS` and `BUILTIN_EXAMPLE_BASE_URLS`;
  - `SAMPLER_KNOB_STAGES`, `GIT_NO_OP_FLAGS`, `USER_SETTINGS_POINTER_WRITES` and `CatalogRoleGates`;
  - `BackendRegistry`;
  - appearance observables, typed over `ArmedCarrierKey`.
- Eleven string tables now use `satisfies` and their readers use `readOwnKey`.
- Real bug: `canonicalMimeOf("constructor")` returned `Object.prototype.constructor`. Test
  `tests/contracts/assets/canonical-mime.contract.test.ts` was red (1 of 4) and is now green.
- Loose reads are typed at their source: the Claude env records, `isSupervised`, `CpuArchitecture`,
  `TemplateKwargs` and `CatalogTree`.
- `isAllowedClaudeRuntimeEnvKey` returns a key predicate.

A3, merged by concept. Each line gives the evidence for the merge:
- `OpenAiCompatApi` (new, contracts wires; response-cache and 8 tests): each api flows into an openai-compat route's `api`.
- `SurfacePolarity` (4 sites): `colorSchemeFor` returns `surfacePolarity(base)`; `ThemeEntry.polarity` is derived from it.
- `Exclude<MessageRole, ...>` (6 sites): `WireRole = Exclude<MessageRole,"system">`; the values compare against `messages.role`.
- `ModelDelta["kind"]` (4 sites): each value flows into `delta.kind`.
- `EmbedInputType` (embed-body and embed-vectors), `ReturnType<typeof storedGenerationServes>`, and the
  `CodeEditorProps`, `LogViewer` and `Tabs` prop types: each value is passed straight into that slot.
- `CheckVerdict["artifacts"]`, `RequestTrace["status"]`, `authConfigFromEnv` fallback: each compares against that field.
- `ENV_SWITCH`/`EnvSwitch` (new, server env contract): the 5 `z.enum` sites in the env record, `rpgTrace`, testkit
  `onOff` and persona-auto-seed.
- `PREFERRED_COLOR_SCHEMES` (new, browser-media.ts; 7 tooling sites): every site feeds the `colorScheme` browser option.
- `HIT_AXES` (new, hit-extent-walk.ts): `walkFrom` and touch-floor `hitExtent`.

A3, named apart, because no production slot matches: `REASONING_SWITCHES`, `COLORIZATION_STAMPS`,
`OPENROUTER_CACHE_HEADERS`, `SCROLL_ENDS` and `SCROLLER_SIDES`.

A2, the home file per fix. No `TEST_CONSTANT_HOMES` or `PACKAGE_TEST_REACHES` row was added.
- `scripts/corpus-fixture.ts` imports `ENV_NO_FILE_KEY` from `@orb/kit/env-file`, a door.
- `generate-seed-vectors.ts` and `measure-local-light-query.ts` import `OWNER_HANDLES_KEY` from
  `@orb/contracts/identity`, a door.
- `measure-local-light-query.ts` imports `LOADED_MARKER_PREFIX` from `local-light-copy.ts`, a zero-import home, through
  a new row in `SCRIPT_INFERENCE_REACHES` in `.dependency-cruiser.ts`.
  - That is a list of script, file and reason. The base rule excludes each listed script.
  - A per-script copy of the rule admits only the door plus the listed files.
  - The script is kept because `package.json` `measure:local-light-query` still runs it.
- The 5 test sites pass under the closed-union ruling.

## Leg 2 final checks (after the second main merge, 9a4eb3fc8e; fix 6cf8e8b065)

- `pnpm typecheck` (all worlds): tc=0. `pnpm depcruise`: dc=0 (11461 modules).
- `pnpm test:tools`: 4 eslint suites, 265 of 265 passed.
- `pnpm test`:
  - the chat-request-witness and chat-wire merge files, openai-compat, resolve, contracts and workbench: 1917 of 1918 passed;
  - the one failure is `message-cap-styled-hold` (linear-time budget). Alternating runs under load 45-64: worktree
    6.6-7.3 s, main 9.0-9.9 s. That is contention, not this change.
- Earlier run: env-file-load and chat persistence timeouts. These reproduce on main at load 19-27 (same test times out); contention.
- `pnpm lint:eslint:changed`: 167 files, 12 errors.
  - One was mine (`check.ts:23` optional chain), fixed in 6cf8e8b065.
  - The other 11 are in the client/server/ui split or are package A3 sites outside my split: share-model.ts:157,
    contracts buddy 1052 and imagery 420 (A3), server env contract 42/61 and record 212/227/841,
    embedding-generation 52, ui class-merge 404.
- Whole-tree measurement (11051 files, `ra17-final4.json`): 177 findings, none in my split.

| package | partial | string-table | predicate | loose-read | else-tail | A3 | A2-key | A2-label |
| - | - | - | - | - | - | - | - | - |
| client | 6 | 18 | 5 | 7 | 0 | 47 | 0 | 0 |
| server | 7 | 9 | 0 | 8 | 0 | 16 | 0 | 0 |
| ui | 1 | 11 | 0 | 2 | 0 | 21 | 0 | 0 |
| contracts | 0 | 0 | 0 | 0 | 0 | 8 | 0 | 0 |
| inference | 0 | 0 | 0 | 0 | 0 | 11 | 0 | 0 |
| kit, plugin-toolchain, workbench, tests, tooling, scripts | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

The A3 counts in contracts and inference are package A3 sites; my A3 split was tests and tooling.

## Leg 3 (228f12e972): review findings from `reports/code-reviewer/2026-12-11-ra17-review.md`

Fixes:
- P2-1: the fixer walks every row value.
  - Rewrites: strict `undefined` tests become `null`.
  - Passes as is: `??`, `?.`, test positions, comparison with a non-nullish value.
  - Follows onward: a held const, a ternary arm, the `&&` result, a return from an unannotated file-local helper (every reference must be a call).
  - Refuses: `typeof`, a call argument, an exported const or function, an annotated helper, anything else. A refused fix leaves the finding.
  - Fixtures: helper rewrite, typeof, call argument, exported holder.
- P2-2: skip a file-local Partial table whose every reference is an argument to `Object.entries`/`keys`/`values`. An exported table is still judged (fixture).
- P3-1: `definesType` needs no declared type plus a `keyof typeof T`. Two refuse fixtures (a declared Partial, a `typeof` with no `keyof`).
- P3-2:
  - Partial: `as`, `let`, nested in a declared literal (no fix).
  - Else-tail: an early return, assignment arms, an unannotated function's inferred return.
  - Loose read: a call result, a computed destructuring key.
  - Fixer: `+?`.
  - One fixture per shape, plus pass controls (early-return prose, a two-test chain, assignments to different targets).
- P3-3: canonical-mime cases are `constructor`, `__proto__` and `CONSTRUCTOR`. Each is red against main's `assets/index.ts` (3 failed of 4) and green after.
- Red proof: 17 new cases fail against HEAD's rule files (`ra17-red.log`).

sw20 false positives, each with a pass case that fails against HEAD (`ra17-red2.log`):
- inline-union heritage `extends Omit<…>`.
- A string table typed by a library type: the check finds the referenced type's declaration in a non-default-lib library file.
- An accumulator filled after declaration (`T[k] =`, `T.k =`, `delete`, `Object.assign`) is skipped for both the string-table and the partial check.
- sw20's 9 `satisfies` tables need no revert.

New sites the widened shapes found in my packages, all made total:
- `CONFLICT_TABLE` row `when` (15): null means every trait; readers in plan/compose.ts read `null`.
- `SAMPLER_ORDER_TOKENS` tokens (2): null means not orderable; sampling.ts reads `null`.
- `BuddyPackLines` (1): `[]` means adds none; `NO_PACK_LINES`; server reactions.ts drops `?? []`.

A3 in contracts and inference (19), merged by concept, with the evidence:
- `EmbedInputType` from a tuple: role-clients `embed`, server embeddings contract `embed`/`embedSole`. They are the same op.
- `RerankSide` (inference contract/roles.ts): openai-compat rerank clamp and local-light pretrimmer. Both cut one `RerankRequest` by side. Named apart from EmbedInputType: the rerank side never flows into an embed.
- `UploadOutcome`: client upload commit reads `UploadResult.outcome`.
- `UnmovedTargetKind`: server sync's `Proof` is the target-move preview answer.
- `ExtractedPromptSource`: server `ResolvedPrompt` becomes `ExtractedPrompt`.
- `CacheTokenField`: both pick `TokenUsage`'s cache fields.
- `UnseededDisposition`: runner `ResumeTarget` is the `SeededSessionDecision` disposition.
- `LocalLightTextEmbedOp`: scheduled-cache's group method is the worker call op.
- `FingerprintReader`: model.ts `Transport.fingerprint` is the raw tap's argument.
- Named apart: `BuddyHatchSeverity` (client macro severity is another concept, left to sw20), `PluginFetchMethod` (plugin ABI), `FetchJsonMethod` (provider fetch). Server egress and showcase card-atlas `GET`/`POST` are left to their owners.

Leg 3 checks:
- `pnpm test:tools`, 4 rule suites: 285 passed, then 101 on the two edited suites.
- `pnpm typecheck` on tooling, contracts, inference, server, client, ui, tsconfig.node, tests-iso and tests-dom: clean.
- `pnpm test`:
  - assets, agent-sdk, local-light, openai-compat, embeddings verbs, imagery: 824 of 824;
  - inference plan, server buddy, contracts buddy: 869 of 871. The 2 timeouts (fork, run-workbench) pass a quiet rerun, 26 of 26.
- `pnpm lint:eslint` on the 35 changed files: clean.
- Whole-tree measurement (`ra17-l3c.json`, 11051 files): 127 findings.
  - client 74: partial 5, string table 12, predicate 5, loose read 7, A3 45.
  - server 31: partial 6, string table 6, loose read 8, A3 11.
  - ui 22: loose read 3, A3 19.
  - Every other package is at 0.

## Leg 4 (7d17bcbef7): re-review of leg 3

The leg 3 section above existed by the time I handed back leg 3; the re-review read the file before it was written.

Fixes. Each has fixtures that fail against 228f12e972: 11 cases fail there and pass here (`ra17-red3.log`).

- P2-1, the fixer refuses any row value that merges with another value:
  - a ternary arm;
  - any operand of `&&`;
  - the right side of `??`/`||`;
  - a helper with more than its one return, or a fall-through.
  - The left side of `??`/`||` still passes: the result is the right side whenever the row is missing.
  - Fixtures: the reviewer's ternary case, an `&&` merge, and a two-return helper. Each now gets no fix and keeps its finding.
- P2, library-typed tables: the string index signature's own declaration decides. With no declaration (a mapped `Record`), the type the annotation names as the whole table decides, reached through the standard wrappers and an indexed access. `Record` itself fixes the keys in our annotation.
  - Fixture: `Readonly<Record<string, Icon>>` with `Icon` from a dependency is reported for both link kinds.
  - Client `glyphs.ts:43,116,132,176` are findings again (for sw20).
- P2, accumulators: a seeded table is an accumulator only when all three hold: typed as a mutable record (no `Readonly`, `readonly` operator or `readonly` mapped modifier), not `as const`, and written with `=` under a key whose type is not a literal.
  - Fixtures, each reported: a literal-key write, a `delete` in uncalled code, `Object.assign` on a Readonly Partial, `Object.assign` on a Readonly string table, and a literal-key row added to a mutable string table.
  - The leg 3 pass cases (computed-key writes into mutable records) still pass.
- P3, inline-union: only the second type argument of Pick, Omit, Extract and Exclude is exempt.
  - Fixtures: `Exclude<"document" | "query", never>` and `Extract<…, string>` are reported.

Checks:
- `pnpm test:tools`, 4 rule suites: 302 passed.
- `pnpm typecheck tooling/tsconfig.json`: clean.
- `pnpm lint:eslint` on the 5 changed files: clean.
- Whole-tree measurement (`ra17-l4.json`, 11051 files): 135 findings.
  - client 79: partial 5, string table 17, predicate 5, loose read 7, A3 45.
  - server 33: partial 6, string table 8, loose read 8, A3 11.
  - ui 23: string table 1, loose read 3, A3 19.
  - Every other package is at 0.
  - The rise from 127 comes from tables the narrowed skips no longer exempt.

## Leg 5 (merge 0f02215149 of main ea84ed7877; fix 05ea537995)

Six conflicts, each keeping both sides; this matches sv21's notes:
- provider-log.ts: main's `ownText` event names beside `rateLimitLevel`. Imports: ProviderId, ScrubbedWarning, ownText, RateLimitSnapshot.
- local-light tasks.ts: RerankSide, plus ownText and ProviderError.
- openai-compat rerank.ts: RerankRequest, RerankSide, ScrubbedText and ownText.
- contract/http.ts: CacheTokenField; ResolvedWarning dropped.
- ollama-native.ts: ChatReplySlot only, with OllamaChatMessage return types and ScrubbedText labels.
- resolve-task.ts: main's local `connectionNotFoundMessage` copy dropped.

Ruling applied: `connectionNotFoundMessage` lives once in `@orb/contracts/inference` and takes the tag that mints the sentence.
- `ownText` cannot take the contracts function's widened `string` as a part. Its `OwnPart` refuses a widened string, by design.
- So the words stay in contracts, and each caller passes its mint:
  - inference `resolve-task.ts` (3 sites) and `roles/runtime-reads.ts` pass `ownText`, which returns `ScrubbedText`;
  - server `domain/connection/contract/errors.ts` and `tests/server/domain/connection/persistence/connections.int.test.ts` pass `String.raw`.
- The `resolve/index.ts` re-export is gone after the merge.

knip found 7 names this branch exported but used only in their own file. All are now file-local, with `//` comments:
- `EMBED_IDENTITY_FACT_NAMES` and `EMBED_API_FACT`;
- `isNullish` in literal-types;
- `PluginFetchMethod`, `TemplateKwargs`, `FetchJsonMethod` and `ScrollerSide`.

Checks:
- Rules over inference, contracts and kit (659 files): 0 findings.
- `pnpm typecheck`: inference, contracts, server and tsconfig.node clean, then contracts, inference, server, tooling, node and tests-iso clean.
- 4 rule suites: 302 passed.
- `pnpm test` on connection, inference resolve/roles/openai-compat/local-light: 1252 passed, 1 skipped.
- `pnpm depcruise`: clean, 11504 modules.
- `pnpm knip`: 0 after the fix. `pnpm knip:prod`: exit 0.
- `pnpm lint:eslint:changed`: 192 files, 7 errors. All are in the sweep split: client share-model.ts:157; server env contract 42/61 and record 212/227/841.

## For other lanes

- UX pass: the Den transcript's error line uses the destructive tone. Kept per the tone roles.
- Server sweep: the `resync-from-story.ts` statePatch typing (planes of `RpgSnapshotState`).

## Open-JSON skip audit

Skip removed 92 loose reads, nearly all parse paths. Typed-source candidates: `connection.features` (fixed),
`resync-from-story.ts statePatch` (planes of RpgSnapshotState; server, not fixed), chat-shapes `nativeBody`
(Ollama request top level, open by design).

## Hazard files (skipped)

stream.ts, fetch-json.ts, secret-scrub.ts, responses-dialect.ts, chat/engine/pipeline.ts route verdicts,
connection/verbs/diagnostics.ts.

## 5301 sites

phrase-ban.ts:389 `delta.kind !== "text"`; image-embed.ts:221,239 (IMAGE_EMBED_APIS).
