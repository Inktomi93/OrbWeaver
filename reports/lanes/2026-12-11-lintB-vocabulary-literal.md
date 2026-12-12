# Lane lintB: item 5247, `orb/vocabulary-literal`

Outcome: the rule is on at zero across `packages/inference/src/**` and `packages/contracts/src/inference/**`. I fixed 210 sites with the extended `literal-to-binding` codemod. There is no baseline, no exemption and no suppression.

## Survey

- I ran `codegraph_explore` on `closedVocabularyRule`, `routeIdentityRule`, the literal-to-binding codemod, "VOCABULARY", and the unwired unions reader (`belongsTo`, `readTuples`).
- `codegraph_callers WIRES` found 13 callers across contracts, client and server.
- `codegraph_impact OUTPUT_CAP_BODY_KEY` found 6 symbols: wire-vocabulary, `body.ts`, `model.ts`, `chat-shapes.ts`, `ollama-native.ts` and `body-shaping.int`, which reaches it only through a file edge.
- ast-grep, each with its scanned-file count:
  - `"agent-sdk"` in inference plus contracts-inference: 64 matches over 340 ts files; the tsx scan covered 0 files, because those trees hold no tsx.
  - `$A satisfies Wire`: the 5 per-backend constants.
  - `OUTPUT_CAP_BODY_KEY` after the change: 0 matches over 8840 ts and 2470 tsx files in packages, tests and tooling. `rg` also finds 0.
- Existing mechanisms, and why each is a different job:
  - `orb/closed-vocabulary` checks a projection into a `string` slot.
  - `orb/no-route-identity-branch` checks a branch on a route's identity.
  - The unwired unions reader produces a dead-member report on the TS 7 native graph, which an ESLint rule (TS 6 program) cannot share.
  - So the rule is new and sits beside them. The orchestrator approved this.

## Design

- The rule lives in `tooling/src/eslint/vocabulary-literal.ts`.
- `VOCABULARY_HOMES` lists each member map with its home file. The checker reads the members.
- The rule refuses a string literal when it sits outside the home and its slot is typed by the vocabulary.
- A slot is:
  - the contextual type;
  - the other side of an equality;
  - the switch discriminant;
  - the left operand of a `??` or `||` default.
- A slot is typed by the vocabulary when either:
  - (a) it holds every member, sentinels of its own allowed; or
  - (b) it holds two or more members and nothing else, under an annotation written from the vocabulary. The annotation must name a type that holds every member, read the member map, or reach either through an alias or a `typeof`.
- Annotations come from the declaration: a variable, a property signature (every union member's), a parameter, a return type or `satisfies`.
- The annotation rule exists because TypeScript interns a union by its members. `ImageSpelling` ("openai" | "openrouter") and a narrowed `Dialect` are the same type object, so only the annotation can tell them apart.
- A slot of one member passes. A generic instantiated at one member reaches annotations that only mention the vocabulary, such as `api: ApiOf<W>` in `route-address.ts`, and `tsc` already holds that spelling.
- Property keys, type positions and module specifiers have no slot, so they pass.
- A tuple has no importable member. `MemberMap<U>` in `@orb/kit/strings` keys a map by the camel-case member name, so `as const satisfies MemberMap<U>` fails `tsc` on a missed, extra or misspelled member. The tuple stays the source.
- The config is one block in `eslint.config.ts`, before the server route-identity block.

## Registered tuples and site counts

| Member map | Home | Sites fixed |
| - | - | - |
| `WIRE` (new, over `WIRES`) | `packages/contracts/src/inference/wires.ts` | 165 |
| `DIALECT` (new, over `DIALECTS`) | `packages/contracts/src/inference/provider-schema.ts` | 26 |
| `WARNING_CODE` | `packages/contracts/src/inference/warnings.ts` | 16 |
| `RERANK_REQUEST` (new, over `RERANK_REQUESTS`) | `packages/contracts/src/inference/features.ts` | 2 |
| `OUTPUT_CAP_FIELD` (new, over `OUTPUT_CAP_FIELDS`) | `packages/contracts/src/inference/features.ts` | 1 (`builtin-providers.ts:243`) |
| `CHAT_BODY_KEY` | `packages/inference/src/contract/wire-vocabulary.ts` | 0: no typed slot |
| `CHAT_WIRE_KEY` | `packages/inference/src/contract/wire-vocabulary.ts` | 0: no typed slot |

- One home per concept: `OUTPUT_CAP_BODY_KEY` in inference was a second member map over the contracts tuple. I deleted it. `OUTPUT_CAP_FIELD` now sits at the tuple's home, and `body.ts` reads it there. `ollama-native.ts` reads `OUTPUT_CAP_FIELDS`. The contracts site at `builtin-providers.ts:243` was invisible to an inference-homed map.
- `BELT_OWNED_BODY_KEYS` and `PLANNED_BODY_KEYS` are module-private tuples. `CHAT_BODY_KEY` is their member map, so it is the one registered.

## The orchestrator's pattern-mining sites

The rule catches all three once their vocabularies are registered:
- `resolve/fact-fold.ts:257` and `catalog/listing.ts:201` (`?? "openai-compatible"`) are now `DIALECT.openaiCompatible`.
- `backends/openai-compat/rerank.ts:218` (`?? "score-params"`) is now `RERANK_REQUEST.scoreParams`.

TypeScript already types a `??` right operand by the left operand. The rule's own `??` branch adds the left operand's annotation for subset lineage. The case "a default after ?? for a subset of the dialect" proves that branch.

## Literals kept as a different concept

- `imageSpelling: "openai"` (`features.ts`, OPENAI_SHAPED_DEFAULTS) and `imageSpelling: "openrouter"` (`builtin-providers.ts`): `ImageSpelling` is its own tuple, `IMAGE_SPELLINGS`. A first pass rewrote the `builtin-providers` site to `DIALECT.openrouter`, and the `features.ts` one also caused an import cycle. Both are reverted, and the lineage check now passes them.
- ChatApi, CatalogReader and ConnectionApi slots that hold a wire's text: `apis: ["anthropic-messages"]`, `api: "agent-sdk"`.
- `OPENROUTER_BUDGET_KEY = "max_tokens"` (`contract/compose.ts:42`): the OpenRouter `reasoning.max_tokens` budget key.
- `OUTPUT_CAP_STOP_REASON = "max_tokens"` (`agent-sdk/turn-stream.ts:54`) and `contract/chat.ts:776`: the Anthropic stop reason.
- `effort: "reasoning_effort"` and `thinkingOff: ...` in `builtin-providers.ts`: members of `EFFORT_SPELLINGS` and `THINKING_OFF_SPELLINGS`, coincident axes (Spine §3).
- Catalog listing fields `max_tokens` and `max_completion_tokens` in `catalog/readers/anthropic.ts`, `openrouter.ts` and `nanogpt.ts`: vendor listing fields.

## Slots the rule passes by design (verified)

I verified these with a full round trip: plant every member read back as a literal, lint, re-apply.
- Computed keys `[WARNING_CODE.x]` in the `plan/compose.ts` knob-name table are names.
- `code: WARNING_CODE.samplingKnobDropped` (`openai-compat/tokens.ts:239,350`) and `code: WARNING_CODE.pinnedRouteFellBack` (`plan/compose.ts:654`) pass. Their contextual slot is a narrowed ResolvedWarning arm. The rule passes such a slot as a single member, or as a subset with no reachable annotation. I did not trace which of the two it is. Those three sites already import the member and keep it.
- Every other planted literal was re-flagged and re-applied. The tree matches the state before the round trip, except for the `imageSpelling` false positive, which is reverted.

## Untyped bodies that spell a registered body key (orchestrator's follow-up)

- `packages/inference/src/backends/openai-compat/raw-tap.ts:84,129,144,159`: `reasoning_content` (CHAT_WIRE_KEY.reasoningContent) in a delta key list and witness tables typed `string`.
- `packages/inference/src/backends/openai-compat/image-embed.ts:112`: `{ add_generation_prompt: true, messages }` (CHAT_BODY_KEY.addGenerationPrompt, .messages) as identifier keys.
- `packages/contracts/src/inference/builtin-providers.ts:498`: `reasoningKeys: ["reasoning", "reasoning_content"]`, a `string[]` slot. The member map lives in inference, which contracts cannot import, so the delta-key vocabulary must move to contracts first.
- `packages/inference/src/catalog/readers/literouter.ts:94`: `EFFORT_PARAMETER = "reasoning_effort"`, a `supported_parameters` member naming the body key.

## Refusal (A3, with evidence)

A body key written as an object key or element key in `Record<string, unknown>` has no slot typed by the vocabulary. The typed gate cannot see it. A text-only match would refuse the different-concept cases listed above. Two cases show both sides: "a body key in an untyped body" passes, and "a wire body key in its key slot" is refused.

## Rule tests and red proofs

`tests/tooling/eslint-vocabulary-literal.test.ts` has 32 cases.

Refused:
- an assignment, an argument, a return, an equality, a switch case;
- a sentinel superset, an array, an `Exclude` subset;
- a dialect `??` default, a subset `??` default, a rerank `??` default in a keyed read;
- a subset tuple built from the member map;
- a warning in a ResolvedWarning, a code comparison;
- a typed body key.

Passes:
- the imported member, the home file with its positive control, the contracts tree;
- a log label, a header, a plain string;
- CatalogReader, ChatApi, ConnectionApi, ImageSpelling and zod-inferred subset slots;
- a generic narrowed to one member, a literal type in place, a total-table key, a type position, an untyped body key.

On HEAD the rule is absent, so every refusal case fails.

I planted each break in `tooling/src/eslint/vocabulary-literal.ts` by hand, because `test:mutation` refuses tooling. Every mutant now fails a test:

| Mutant | Failing cases |
| - | - |
| single-member guard | 1 |
| type gate | 4 |
| sentinel superset | 2 |
| lineage check | 2 |
| member-map read | 1 |
| equality slot | 2 |
| switch slot | 1 |
| `??` slot | 1 |
| home admission | 1 |

Two earlier mutants survived, treating keys and `TSLiteralType` nodes as values. They showed a name guard was unreachable, and I deleted it.

## Codemod

- `tooling/src/codemods/literal-to-binding` gained an optional `at` list: 1-based `line:column`, as ESLint reports it. A plan built from the typed rule's JSON rewrites only those sites.
- The fixture is `tests/positions`: Wire slots are rewritten, and a CatalogReader slot of the same text is left alone.
- `pnpm test:tools tests/tooling/codemods/fixtures.suite.repo.int.test.ts`: 59/59.
- Workflow validate: 0.
- The dry-run file set equals the plan's 30 files. A re-run after the apply changes 0 files.
- The plan generator was a scratch script; the plan JSON was deleted.

## Run cost

`TIMING=all` reports the rule's own time as 22 to 57 ms across runs over inference plus contracts-inference, 0.1 to 0.2% of rule time. The whole ESLint run over both trees takes about 49 s wall.

## Merge-order file list (overlap with lane 4044 in `backends/openai-compat/` and `plan/`)

- `packages/inference/src/backends/openai-compat/body.ts`
- `packages/inference/src/backends/openai-compat/index.ts`
- `packages/inference/src/backends/openai-compat/ollama-native.ts`
- `packages/inference/src/backends/openai-compat/reachability.ts`
- `packages/inference/src/backends/openai-compat/rerank.ts`
- `packages/inference/src/backends/openai-compat/tokens.ts`
- `packages/inference/src/plan/compose.ts`
- `packages/inference/src/plan/structured.ts`

`eslint.config.ts`: one added block before the server route-identity block. Lanes 5244–5246 edit the same file.

## Follow-ups (new board items)

1. "The per-backend wire aliases read WIRE directly"
   - What: `AGENT_SDK_WIRE`, `ANTHROPIC_WIRE` (2 files), `GOOGLE_WIRE` (2 files), `LOCAL_LIGHT_WIRE` and `OPENAI_COMPAT_WIRE` are now `WIRE.x` aliases. Fold them into `WIRE.x` and `typeof WIRE.x` at their 46 use sites.
   - Why: one name per member.
   - Done: no wire alias constant is left in `packages/inference/src`.
2. "Register the effort and thinking-off spellings"
   - What: add member maps for `EFFORT_SPELLINGS` and `THINKING_OFF_SPELLINGS`, and register them.
   - Why: their bare spellings in `builtin-providers.ts` sit in typed slots.
   - Done: both are on at zero.
3. Type the untyped bodies listed above; the orchestrator files this one.

## Commands and results

- `pnpm lint:eslint packages/inference/src packages/contracts/src/inference` plus the touched tooling, test and config files: exit 0.
- `pnpm typecheck packages/inference/tsconfig.json packages/contracts/tsconfig.json packages/kit/tsconfig.json tsconfig.node.json tooling/src/codemods/tsconfig.json`: exit 0. I re-ran kit and contracts after un-exporting `MemberName` and `OutputCapField`: exit 0.
- `pnpm test:tools tests/tooling/eslint-vocabulary-literal.test.ts`: 32/32.
- `pnpm test tests/inference tests/contracts`:
  - 3970 passed, 3 timed out, all three in `tests/inference/backends/wire/chat-request-witness.int.test.ts` (5000 ms under load from the mutant runs).
  - An earlier run had one timing failure in `tests/contracts/chat/message-cap-styled-hold.test.ts`.
  - Both files re-run alone pass, 29/29.
- `pnpm knip`: exit 0.
- `pnpm codemod jssg test` (tsx): 10/10. Under `-l typescript`, the existing `jsx_b.tsx` fixture fails because it needs the tsx grammar. That failure predates this lane.
- Not run (orchestrator's): whole-tree depcruise, all-world typecheck, `pnpm lint:eslint:parts`.
