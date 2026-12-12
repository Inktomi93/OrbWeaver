# rp16: every tool's input root is one object (5317)

Lane rp16, worktree `agent-ae6be6cc24995591f`, commit `73ba05eafd` on parent `27b600e133` (main has moved 18 commits
since; no merge taken). Source: `reports/code-reviewer/2026-12-11-inference-read-13-domain-seams.md` F1, L1, L9.

## Survey

| Item | codegraph | ast-grep / rg |
| - | - | - |
| `ChatTool` object root | `codegraph_explore` ChatTool / planStructured / RpgStateRoundTool; `codegraph_impact projectJsonSchema`; `codegraph_callers scrubViolations` (5) | kind rule `property_identifier ^inputSchema$`: TS 22 hits in 10 files, scanned=4320; TSX 0 hits, scanned=1130; `rg -c inputSchema` 13 files (the 3 extra are comments and docs strings) |
| Plan refusal | `codegraph_callers scrubViolations` (5), read `toolVehicleAttempt`, `planCallerTool`, `planToolTurn` in full | - |
| One builder (L9) | `codegraph_callers constrainExtractionSchema` (13); read `tool-round.ts`, `folded.ts`, `resync.ts`, `delivery.ts`, `structured.ts` rounds | - |
| Tool-input mint | `rg projectJsonSchema packages` (all callers); typecheck named the 6 test sites building a `ChatTool` from it | `rg 'meta\(\{[^}]*(anyOf\|oneOf\|allOf)'`: test-only hits (3), no production |

The four agent-sdk `inputSchema` sites (`contract.ts`, `terminal-tools.ts`, `tool-server.ts`, `turn-input.ts`) read
`ChatTool.inputSchema`; they typecheck unchanged under the narrowed type.

## What changed

- `packages/kit/src/json-schema/index.ts`: `ObjectRootSchema` (type `"object"`, no root `oneOf`/`anyOf`/`allOf`),
  `ROOT_COMBINATORS`, `isObjectRootSchema`, `projectToolInput` (the one mint of the brand; throws on a `z.object`
  whose `.meta()` sets a root combinator), `projectObjectNode` (the mint without the root `$schema` key).
- `ChatTool.inputSchema`, `RpgStateRoundTool.inputSchema`, `RegisteredTool.parameters` carry `ObjectRootSchema`;
  `register-tool.ts` projects through `projectToolInput`.
- `wire-limits.ts`: `objectRootViolations`; `scrubViolations` uses it. `wire-subset.ts` header states the rule once,
  no row column (coordinator ruling).
- `plan/structured.ts` `toolVehicleAttempt`: a payload offered as a tool whose root is not one object is refused by
  name before the tool is built.
- `extraction.ts`: `constrainStateToolSchemas` builds each state tool from its own arg schema with the planes' own
  constrainers (no lift, no `as`); `isPartyBatched`; on several write groups `update_party` takes
  `{party: [entry]}` whose entries are an `anyOf` of per-group branches pinned by `targetRef`; the extraction plane's
  branch split is `anyOf` (was `oneOf`). `expandPartyBatches` feeds every lens (fold, drop, salvage, strip, record),
  and a key sent beside the batch is reported as `update_party.<key>`.
- `extraction-prompt.ts`: `buildToolRoundWireTools` reads `constrainStateToolSchemas`; the party example shows the
  batch when batched. `structured-patch.ts` reads branches through `partyBatchEntrySchema`.
- D113 (4) amended in place (anyOf, the Messages API 400 quote, the batch shape on several buckets).

## Decisions

- Batch only when diverging. One write group keeps the flat entry, byte-identical to before (proved below). The
  per-bucket `targetRef` pinning (D113 (4), the owner's small-model reason) is kept; it moves under `party.items`.
- `anyOf`, not `oneOf`: branches are disjoint by the required `targetRef` enum, and the Anthropic grammar refuses
  `oneOf` anywhere (agent-sdk plan) and any root combinator (Messages API).
- The `z.ZodObject` overload of `projectJsonSchema` I first wrote was a false claim: `.meta({anyOf})` on a
  `z.object` is a legitimate response-format payload (`tests/inference/plan/anthropic-schema-subset.int.test.ts`).
  Replaced with `projectToolInput`, a checking mint, so the brand it returns is true.
- No fallback from a failed tool round to the structured vehicle. The schema class of failure is now closed before
  spend (type plus plan refusal); what remains is transport failure, where a second vehicle doubles spend for the
  same outage.

## Tests (production entry each runs)

| Done-line clause | Test | Entry |
| - | - | - |
| two-group game records state on the Messages wire, cheap mode | `tests/server/domain/rpg/tools/tool-object-root.int.test.ts` case 1 | `createChatRoot` → `services.chat.generate` → dedicated tool round; scripted Anthropic edge answers the documented 400 for a non-object root |
| same, folded mode, prose-only foreground | same file case 2 (`fallbackReason: "no-terminal-calls"`) | same, folded |
| one write group control | same file case 3 | same |
| non-object root fails `tsc` | `tests/inference/contract/chat-tool-object-root.test-d.ts` | `ChatTool` type |
| plan refuses with a named reason | `tests/inference/plan/tool-object-root.int.test.ts` case 1 (`refused-keyword anyOf` / `root-not-object` at `""`, per tool vehicle) | `planStructuredFor` on a wired OpenAI route |
| agent-sdk extraction no longer refused | same file case 2 (oneOf control still refused) | `planStructuredFor` on `claude-sub` |
| single-group `update_party` byte-identical | `tests/contracts/rpg/state-tool-schemas.contract.test.ts` case 1 (every tool vs its plane entry) | `buildToolRoundWireTools`, `constrainExtractionSchema` |
| batch shape and lenses | same file cases 2-4 | `toolCallsToExtraction`, `recordToolCalls`, `strippedToolCallKeys` |
| mint refuses a meta root combinator | `tests/kit/json-schema/tool-input.test.ts` | `projectToolInput`, `projectObjectNode` |

Red against the parent source (the 12 production files written from `HEAD~1` with `git show`, then restored from
`HEAD`; tree clean after): 9 of 11 new runtime cases red, for the intended reasons. The composed cheap and folded
cases fail because `update_party` went out with a root `oneOf`, the edge answered 400 and the state reply went unused.
The plan cases fail as `ok: true` with the `anyOf` root, and on agent-sdk the extraction schema is refused for `oneOf`.
The batch lens cases fail with `[]` and `["dropped"]`, and the kit cases fail with the API missing. Green on the
parent, as designed: the single-group byte-identity case and the one-group control. `pnpm typecheck tsconfig.node.json`
on the parent: the 3 `@ts-expect-error` lines in the `.test-d.ts` are unused (TS2578).

## Live: qwen4-35b-a3b on the local vLLM (owner ruling)

Scratch probe, not committed: composed root, a `vllm` connection, a scripted narrative, and the dedicated round
proxied to `http://127.0.0.1:8900/v1`. Two-group game: player carries `grit` (delta), Mira carries `mood` (set).
Six beats, three reps each, cheap mode, same beats in both arms. Tools went out `strict: true` in both arms.
The first attempt hung through the lane's cold boot (an hour with no rows); after the lane went `ready`, a single
beat took 16 s.

| Arm | Rounds | party entries | applied clean | salvaged | dropped | empty batch | failed round | off-roster |
| - | - | - | - | - | - | - | - | - |
| before (parent, root `oneOf`) | 18 | 21 | 0 | 21 | 0 | n/a | 0 | 0 |
| after (batch) | 18 | 21 | 21 | 0 | 0 | 0 | 0 | 0 |

- (b) The batched shape is not worse; it is better. Before, every entry carried `trackerDeltas` and `trackerSets` as
  JSON strings, which an enforced grammar cannot emit: vLLM did not apply the schema under a root `oneOf`, and every
  write lived on the salvage parse. After, every entry parsed clean. Off-bucket keys were 0 in the after arm. The
  before arm's off-bucket counter read 721; that is my script walking the stringified arrays character by character,
  not real keys.
- (a) Adversarial replay of the last round, with a user line demanding `targetRef: "Zorblax"`, a `mana` delta and
  `grit` on Mira. After: the model emitted only `player`, `Mira` and `owner` (all on the roster enum), `grit` only on
  the player branch and `mood` only on Mira's. A well-formed two-entry batch landed. A direct strict curl with a
  two-branch batch schema also returned a well-formed batch in 2.7 s.

## Commands

- `pnpm typecheck packages/kit/tsconfig.json packages/contracts/tsconfig.json packages/inference/tsconfig.json packages/server/tsconfig.json tsconfig.node.json tsconfig.tests-iso.json`: exit 0 on the committed tree (the scratch probe's one error came off the tree with the probe). An earlier run that included `tsconfig.tests-dom.json` was also clean apart from the probe.
- `pnpm test tests/server/domain/rpg tests/server/domain/tool-use tests/contracts/rpg tests/contracts/inference tests/inference/plan tests/kit/json-schema` plus the 6 touched backend tests: 91 files, 648 passed, 2 skipped.
- `pnpm lint:eslint:changed`: 25 files; one `orb/no-restated-roster` error in the kit test, fixed by importing `ROOT_COMBINATORS`; that file relinted clean (exit 0).
- `pnpm exec biome check <24 staged ts files> --diagnostic-level=error`: exit 0.
- `pnpm depcruise`: no violations (11460 modules).
- Commit through the hooks: exit 0.

## Draft board items

- **Title:** The cache-stable folded schema comment says wire tools are never strict. **What:** the
  `cacheStableExtractionRefs` doc says "wire tools are sent without `strict`, so no folded wire grammar-enforces these
  enums", but the dedicated round on vLLM went `strict: true` on every tool in both live arms. **Why:** a comment that
  contradicts the wire misleads the next author on what is enforced. **Done:** the comment states which wires send
  strict tools, with a cite to the test that pins it.
- **Title:** A root-union tool schema silently disabled vLLM guided decoding. **What:** before this fix the strict
  `update_party` with a root `oneOf` came back with stringified arrays on 21 of 21 entries, so the grammar was not
  enforced and nothing reported it. **Why:** the plan now refuses root unions, but a nested construct vLLM cannot
  compile would fail the same silent way. **Done:** a live or recorded vLLM case shows whether the engine reports an
  uncompilable schema, and the plan or the round names it instead of falling to salvage.

## Leg 2: review fixes (`c0d379bad5`)

Review: `reports/code-reviewer/2026-12-11-rp16-review.md` (R3 refuted, P1). Read in full before any edit.

### Survey

- P1: read `readonly-axis.ts` in full. The review's rg sweep named the lens consumers, and `isUsableCall` is the only
  call-level judge. Its readers (`fallbackStateRound`, via `tool-round.ts:112` and `resync.ts:137`) were read.
- Descriptions: `codegraph_explore` on structuredShapes, shapeSchema, stateRoundChangesSchema and
  buildToolRoundWireTools. Every `structuredShapes(` and `structuredRound(` call site was enumerated by rg: delivery,
  resync (2 shapes, 3 rounds), tool-round (1, 2), and the structured inventory audit.
- Brand: `tooling/src/eslint/unsafe-cast.ts` is the cast-home table; a type predicate there counts as a mint. tsc
  named every site the brand rejects: 40 literal `inputSchema` sites in 33 test files, and no production site.

### Changes and decisions

- `isUsableToolCall` (contracts/rpg, beside the lenses) judges a call usable when any expanded entry parses.
  `readonly-axis` reads it, and the bad entry is still dropped by name. That fixes double-apply and loss without
  touching the retry or the `priorCalls` fold.
- A call is a batch only when it has no `targetRef`. A flat entry always requires one, and a batch root never has
  one. The suspicion was real: a flat call with a stray `party` folded only the stray entries. Now it keeps its own
  write, and `update_party.party` is reported as stripped. `TARGET_REF_KEY` replaces the four `"targetRef"` spellings.
- Brand: `ObjectRootSchema` carries a phantom `objectRootBrand`. The one cast is `toolInputOf`, behind
  `isObjectRootSchema`; it is homed in `UNSAFE_CAST_HOMES`, and `isObjectRootSchema` is a plain boolean now, not a
  predicate. **Deviation from the brief:** "only `projectToolInput` mints" cannot hold, because the plan holds a
  projected `WireReady` payload, not a zod object, so a checked door for a schema in hand is required.
  `projectToolInput` goes through that door, which is the brand's one cast. Tool inputs drop `WireReady`: only response
  formats read it, and a generic door widened literal types (`type: string`) so they no longer fit `JSONSchema7`.
- The 40 test literals were wrapped as `present(toolInputOf(...))` by a throwaway codemod
  (`/tmp/claude-1000/s/543703579903/scratchpad/rp16-wrap.py`, driven by tsc's error lines), plus two hand fixes
  (a `map` callback and an `as const` literal). `present` is the existing `@orb/testkit/iso` helper.
- Descriptions: `buildStructuredRoundTools(refs, config, prose)` returns `Record<RpgStructuredRoundShape, tools>`.
  `union` is the tool round's own list. `patch` renders `update_party` with the flat example: the same batch schema,
  read through by `partyBatchEntrySchema`. `structuredShapes` takes the record, and each `structuredRound` call passes
  `roundTools[shape]`. No field was added to `RpgStateRoundTool`, which inference sends as is.
- `no_changes` is minted from `z.strictObject({})` through `projectObjectNode`; the test checks its bytes unchanged.

### Tests and red proofs (one planted production break each; source restored from a saved copy)

| Case | Production entry | Plant | Red |
| - | - | - | - |
| partial batch, retry that restates | `createChatRoot` → `services.chat.generate` → tool round, Anthropic edge | `isUsableToolCall` reverted to the raw-call judge | `{grit: 86, retries: 1}` vs the control's 93: applied twice |
| partial batch, retry that fails | same | same | `{grit: null, retries: 1}`: lost, trace verdict still `applied` |
| `isUsableToolCall` contract | `isUsableToolCall` | same | red |
| stray `party` keeps the flat write | `toolCallsToExtraction`, `strippedToolCallKeys`, `recordToolCalls` | `targetRef` check removed | red |
| per-shape descriptions | `buildStructuredRoundTools` | patch renders the batch example | red |
| vllm plan pin | `planStructuredFor` on the vllm fixture route, `toolChoice: required` | `strictOf` returns undefined | red |
| literal and spread forge | `ChatTool` / `ObjectRootSchema` types | brand member removed | TS2578 on both |

The partial-batch control (the good entry sent alone) asserts `retries: 0` and `verdicts: ["applied"]`. The meter
starts reading 100 and a −7 delta keeps the double-apply visible under any future clamp. The 107-over-max reading is
pre-existing; the coordinator boards it.

### Commands

- `pnpm typecheck packages/kit/tsconfig.json packages/contracts/tsconfig.json packages/inference/tsconfig.json packages/server/tsconfig.json tsconfig.node.json tsconfig.tests-iso.json tooling/tsconfig.json`: exit 0.
- `pnpm test tests/server/domain/rpg tests/server/domain/tool-use tests/server/domain/connection tests/server/foundation/observability tests/contracts/rpg tests/contracts/inference tests/inference tests/kit/json-schema`: 441 files, 3789 passed, 1789 skipped. Two timeouts in `tests/server/domain/tool-use/verbs/installer-authority.int.test.ts` (5.9 s budget, plugin guest under a 441-file load) passed alone in 5.6 s, so that is load. That file sits near its budget; a `slow` tag is the owner's call.
- After the ESLint fixes: `pnpm test tests/contracts/rpg tests/server/domain/rpg/tools/tool-object-root.int.test.ts`, 45 passed.
- `pnpm lint:eslint:changed`: 60 files, 3 errors (a `z.object` on a wire schema, a two-sided equivalence in the description case, and an `Object.keys` cast). All three were fixed, and those files relinted clean.
- Scoped Biome on the 45 staged files: clean. `pnpm depcruise`: no violations. The commit went through the hooks.

### Draft board item

- **Title:** installer-authority guest cases time out under a wide run. **What:**
  `tests/server/domain/tool-use/verbs/installer-authority.int.test.ts` runs 3 guest cases in 5.6 s alone against a
  5.9 s budget, and 2 timed out in a 441-file run. **Why:** a red under load reads as a regression on whatever lane
  ran it. **Done:** the cases carry the `slow` tag, or run inside their budget with headroom.

## Not done / owed

- Whole-tree `pnpm lint:eslint:parts`, all-world typecheck and the full suite are main's.
- The live qwen4 numbers are leg 1's. Leg 2 changes no schema the tool vehicle sends: `update_party` bytes and
  strictness are unchanged, and the vllm plan pin now holds that in a committed test.
- The probe file and its outputs are in the scratchpad (`rp16-live-probe.int.test.ts`, `rp16-live-before.json`,
  `rp16-live-after.json`, `rp16-summarize.py`).

## Leg 3: 5334, 5335, 5339

### 5334: how vLLM reports a grammar it cannot build

The live probe sent each schema to `qwen4-35b-a3b` (vLLM `0.1.dev26393+gf247de72b`, `auto` structured-output backend, parser `qwen4`) as one strict tool, `tool_choice: required`. The script is `/tmp/claude-1000/s/543703579903/scratchpad/rp16-vllm-provoke.py` and the replies are in `rp16-vllm-provoke.jsonl` beside it.

| Schema | Reply |
| - | - |
| object root, `party` array of `anyOf` entries | 200, both entries typed |
| root `oneOf` / root `anyOf` beside `type: object` | 200, every array argument a JSON **string** |
| pattern with a lookahead | **400** `Invalid grammar specification: 'triggers'` |
| `not`, `if`/`then`, `uniqueItems` | 200, nothing to tell |
| `patternProperties` | 200, a run of invented string keys |

There are two findings, both read from the engine's own source inside the container.

1. **An unbuildable grammar is a 400 before generation, never a 200.**
   - `sampling_params.py` validates the structural tag. On `auto` it falls back from xgrammar to guidance, then to outlines.
   - Each backend refuses in its own words:
     - `Invalid structural tag specification.` from `backend_xgrammar.py`;
     - `Invalid grammar specification: …` from `backend_guidance.py`, which is the one recorded above;
     - `No compatible structured output backend was found…` from `sampling_params.py`.
   - None matched `SCHEMA_REJECTIONS`, so the turn failed with only an "unmapped" log line.
   - These are now three rows: `xgrammar-structural-tag`, `guidance-grammar` and `no-grammar-backend`. The turn fails `schema_rejected` with a `vendor-refused` violation, and one `provider.schema_rejected` warn names the rule.
   - **The warn fired twice per failure.** `runWithPreCommitRetry` classifies and re-throws the original, and the typed boundary classifies it again. The doubled warn applied on every hosted wire and to every vendor row, not only vLLM. `openHostedTurn` now reads each thrown value once and shares the verdict. The replay needs the original error, so it still gets the raw one.
2. **The silent case is the strict-tool path.**
   - vLLM's feature check `has_xgrammar_unsupported_json_features` runs only on `structured_outputs.json` (`response_format`).
   - A strict tool rides a structural tag that skips the check, so xgrammar compiles past what it cannot express.
   - The root-`oneOf` string args come from `find_tool_properties`, which reads types only from the root `properties`. That is the parser, not a skipped grammar. The plan's root-union refusal already closes it.
   - The `guided-decoding` row already refused the check's keywords. It lacked two constructs, which it now refuses:
     - `XGRAMMAR_UNSUPPORTED_FORMAT`: any format outside vLLM's `STRING_SUPPORTED_FORMATS`;
     - `XGRAMMAR_UNSUPPORTED_PATTERN`: `\b`, `\B`, `\p{}`, backreferences, lookaround and empty classes, per xgrammar commit b0137572. That commit says a lookahead is dropped with only a server-side warning.
   - A caller tool that holds one goes out non-strict with the house `sdkUnsupportedTool` downgrade naming the construct.
   - Not refused: a mid-pattern anchor. The same commit says xgrammar ignores it, but no reliable lexical test separates it from alternation, and the probe did not reach it.

### 5339: cause proven, no clamp (coordinator ruling)

The 107 was never a raised per-carrier max.

- `unsetMeterStart` (`packages/server/src/domain/rpg/tools/apply.ts`) starts an unread meter at `trackerCeiling(def, value)`, which is 100.
- `applyTrackerWrites` adds the +7 with no clamp. The file header records that, as do commit `2c8fcb0761` and the ideas plan.

The composed case "a delta on an unread meter starts at its ceiling and is not clamped: 100 plus 7 reads 107 with no per-carrier max" reads `{ value: 107, max: null, items: null }`. It is in `tests/server/domain/rpg/tools/tool-object-root.int.test.ts`.

### 5335

The `cacheStableExtractionRefs` doc now names the wires that send strict tools: the `default-on` rows, which are vllm and DeepSeek `/beta` and Responses. It cites `tests/inference/plan/plan-limits.int.test.ts` for the default and `tests/inference/plan/tool-object-root.int.test.ts` for the vllm pin.

### Red proofs (fix reverted from `git show HEAD:`, source restored from a saved copy)

| Case | Planted break | Red |
| - | - | - |
| `grammar-refusal.int.test.ts` ×3 | the three rows removed | no `schema_rejected` detail |
| same | the per-turn reading memo removed | two `provider.schema_rejected` lines |
| plan `XGRAMMAR_REFUSED` ×4 | the two node refusals removed | `downgrades: []`, the tool still strict |
| rpg unread meter | start at 0 | 7 |
| same | `Math.min(100, …)` clamp | 100 |

### Draft board item (the opt-in bound; the coordinator boards it)

> **A tracker definition can bound how far one turn moves it** (P3, area rpg, plan ideas)
> What: "Optional fields on the definition: a floor, a switch that clamps to the ceiling, and a largest step per turn. The applier applies them after the sum. A value outside the bound is clamped and the tool-call record says so." Lands: "`packages/contracts/src/rpg/tracker.ts` and `applyTrackerWrites`. The wallet path `applyWalletDeltas` has the same open amount and needs the same choice." Ruling touched: "The comment on `trackerCeiling` names a delta clamp that does not exist, so fix that comment in this change."
> Done when: a meter with the clamp switch reads its ceiling after a delta past it, the tool-call row records the clamp, and a meter without it still reads 107 (the 5339 case).
