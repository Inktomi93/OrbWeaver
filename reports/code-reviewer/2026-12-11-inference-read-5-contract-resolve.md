# Inference read, chunk 5: `contract/` and `resolve/`

Verdict: **GOOD TO GO** for this chunk. No P1 or P2. Four P3 findings, one probe-backed suspicion and a lockstep list. None blocks.

Tree: main at `3be2b845b8` when the read started. Main moved to `d907c32e1e` (a release merge) during the review. `git diff --stat 3be2b845b8 d907c32e1e -- packages/inference/src/contract packages/inference/src/resolve` is empty, so the line numbers hold.

## Coverage

I read every file in both directories in full: 37 files under `packages/inference/src/contract/` and 15 under `packages/inference/src/resolve/`. I also read this law in full:

- `.claude/rules/inference.md` and `.claude/rules/contracts-and-kit.md`;
- `docs/law/inference-model-facts-detail.md`, `docs/law/inference-door-exports-detail.md` and `docs/law/Tier-3b-Providers.md`;
- `docs/adr/0374-a-custom-endpoint-is-fully-user-declared.md`;
- the prior adjudications in `reports/code-reviewer/2026-12-10-inference-full-read-verdicts.md`, so I would not re-raise settled drafts.

I read `docs/law/Spine-TypeScript-and-Patterns.md` only for the union and table rules the standards cite. I opened the `capability/floor.ts` stages that `fact-fold.ts` calls through codegraph, but did not judge them: they belong to another chunk.

Survey:

- **Export scan.** A scratch script ran `rg -w` over `packages`, `tests`, `tooling` and `scripts` for every `export` in the chunk. Six exported types are used only in their own file: `PostureFacts`, `CarriedAudioType`, `GoogleThinkingLevel`, `ReasoningSpellingOf`, `CarriedProviderError`, `ReaderFacts`, `ExplanationResolveOutcome` and `FoldedAddress`. The inference workspace in `knip.ts:161-162` sets `ignoreExportsUsedInFile: { interface: true, type: true }`, so this is house policy, not a dead export. `EMBED_INSTRUCTION_IGNORED` is exported only for `tests/inference/roles/embed-knob-warning.int.test.ts`; production uses it at `resolve/embed.ts:19`. No runtime export in the chunk is dead.
- **Door table.** I diffed the door's runtime exports from `contract/` and `resolve/` (`packages/inference/src/index.ts:78-129`) against `docs/law/inference-door-exports-detail.md`. Every one has its row. One export outside this chunk has none (L8 below).
- **Re-declared shapes.** I compared against `packages/contracts/src/inference/`. No contract type re-declares a contracts shape outright. Two tool-choice shapes are hand-listed beside the forms tuple (L5).

## Findings

### F1 [P3] `isPlainSampler` is a hand-written type predicate. A new effective knob passes `tsc` and throws at run time

- **Where:** `packages/inference/src/resolve/effective-knobs.ts:85-89` (`PlainSampler = Extract<EffectiveKnob, keyof ResolvedSampling>`), its predicate body `knob === "seed" || SAMPLING_RANGE_KNOBS.some(...)`, and the switch default at `:125-126`.
- **Law:** Spine-TypeScript (a union is a tuple plus a total `Record` or `assertNever`) and inference standard 1 ("a new member of any union fails `tsc` at every table that handles it").
- **Failure:** add any `ResolvedSampling` key that is also a `UserIntent` key to `EFFECTIVE_KNOBS` (`packages/contracts/src/preset/index.ts:4453`). `slopStrength` qualifies. The predicate's type says that knob is a `PlainSampler`, so the switch's `never` narrowing excludes it and `assertNever` compiles. At run time the body returns `false`, so the knob reaches the switch default and `effectiveKnobReadings` throws `effective knob probe: unhandled member slopStrength`. That function backs `preset.resolveEffective`, so the preset deck's effective read would fail for every preset.
- **Probe (worktree at HEAD, removed afterwards):**
  1. I planted `"slopStrength"` in `EFFECTIVE_KNOBS`.
  2. `pnpm typecheck packages/inference/tsconfig.json` exited 0.
  3. Positive control: a planted `const r5Control: number = "planted"` in the same file failed that command at `effective-knobs.ts(148,14)`, so the scope covers the file.
  4. A scratch `pnpm test` case asserting the throw passed.
- **Fix:** one tuple, `PLAIN_SAMPLERS = [...SAMPLING_RANGE_KNOBS, "seed"] as const`. Check it both ways against `PlainSampler` with a type equality, and make the predicate read the tuple.
- **Board:** no item. 3740 and 4090 cover client labels, not this probe.

### F2 [P3] `contract/index.ts` re-exports runtime port shapes, which the law reserves to the package root

- **Where:** `packages/inference/src/contract/index.ts:96-106` re-exports `DocumentUploadKey`, `DocumentUploadStore`, `StoredConnectionRead`, `SpawnIdentity` and others from `runtime.ts`. The door then forwards `DocumentUploadStore` and `StoredConnectionRead` through it (`packages/inference/src/index.ts:57,71`), beside the direct forward of the other port shapes (`:101-108`).
- **Law:** `docs/law/Tier-3b-Providers.md` §6: "`packages/inference/src/index.ts` ... forwards the port shapes owned by `packages/inference/src/contract/runtime.ts` ...; no other module re-exports them."
- **Failure:** the port shapes have two forwarders. A port shape removed from `runtime.ts` must be removed in both places, and the door takes the same family through two paths.
- **Fix:** forward both shapes from `./contract/runtime.ts` in the door's port block, and drop the port shapes from `contract/index.ts`. Package-internal readers import `../contract/runtime.ts`, as the resolver already does.
- **Board:** none.

### F3 [P3] Log contract shapes use loose types where the closed union exists

- **Where:** `packages/inference/src/contract/http.ts:98` (`turns: Record<string, unknown>`), `:182-183` (`requested` and `applied` as `Record<string, unknown>`), `:192` (`model: string`, where `ModelId` exists), `:197` (`finishReason: string | null`, where `NormalizedFinishReason` exists) and `:206` (`knob: string`, where `SamplerKnob` exists). Also `packages/inference/src/contract/wire.ts:63` (`resultUsage: object | null`).
- **Law:** AGENTS.md "No escape hatches" (no `unknown` or loose index signature), and standard 7 (a closed vocabulary types every list over it).
- **Failure:** a renamed sampler, model id or finish reason keeps compiling at the log seam, so `provider.sampling` and summarize-item lines can carry a spelling no reader expects. The effect is on observability only.
- **Board:** none.

### F4 [P3] The binding-fold hop list in the law and in `precedence.ts` disagree in shape

- **Where:** `docs/law/Tier-3b-Providers.md` §10 item 2 says `binding(actor, task) → binding(actor, ridesOn) → binding(funder, task) → binding(funder, ridesOn) → none`. The code runs two hops over one slot (`packages/inference/src/resolve/precedence.ts:121-123`, `bindingTaskOf` at `packages/contracts/src/inference/tasks.ts:143-148`), and its header says so (`precedence.ts:1-3`).
- **Behaviour:** the same. A non-routable task can hold no binding row, so its `task` hop always misses.
- **Failure:** a reader of the law expects four lookups and a task-own hop that does not exist. It is a law line restating code, and it has drifted.
- **Fix:** restate §10.2 as the code's slot form, citing `bindingTaskOf`.

## Suspicions (not boarded)

- **S1: a declared-dtype mismatch fails a whole readout instead of reading as that row's own state.** `withLocalLightEmbedDtype` (`resolve/resolve-task.ts:126-144`) throws `invalid`. `isResolveRefusal` (`:72-74`) does not count `invalid`, so `checkAvailability` rethrows (`resolve/availability.ts:58-60`). Then `listBindings` (`packages/server/src/domain/connection/verbs/bindings.ts:106-108,146`) loops tasks with no isolation, so one row fails the whole Model-roles readout.
  - Probe (scratch case through `createRuntimeRoot`): `availability` on a local-light row declaring `fp32` against the served `q8` threw `ProviderError: local-light embedding dtype "fp32" is not served by this deployment (served dtype: "q8")`. It returned no verdict.
  - Not boarded, under finding discipline 2: the seed stores `declared: null` (`local-light-seed.ts:149`), and the client has no dtype editor (`connection-capability-fact-model.ts:290` `dtype: NONE`). An explicit dtype reaches the store only through the raw API, and then only if `LOCAL_LIGHT_EMBED_DTYPE` changes after the bind.
- **S2: the capability-pane baseline drops the declared capability patch but keeps the declared features.** `fact-fold.ts:333-346` passes `declared: []` but the same `features`, which the connection's `declared.server` and route entry folded (`behave-as.ts:147-155`). Route-fact leaves set from declared features (prefill switch, thinking reads) then match in both "with" and "without" panes. Whether the baseline should omit declared features is a design question.
- **S3: served-window clamp versus ADR 0374.** `servedWindowOf` (`fact-fold.ts:135-150`) lets a server-stated window beat the user's declared window, and documents the choice. Standard 5 says the user's declaration wins. Under finding discipline 1 this is documented intent, not a defect. But neither `inference-model-facts-detail.md` nor Tier-3b §8 names this exception. If the owner wants the law complete, it is a one-line law row.

## Checked and clean

- **Precedence.** No born default, and `scope: owner` skips the actor hop (`precedence.ts:121-131`).
- **Coherence.** A pin on an api the row does not speak refuses; `auto` takes the first route serving the kind (`coherence.ts:32-67`).
- **Offered routes.** On a pin, only the pinned api's carrying routes are offered, and the other apis go to `unpinnedRoutes`. `chosen` falls to the first carrying route. The type admits no single-route offer (`resolve-task.ts:166-201,321-398`).
- **Owner check.** One refusal text for missing, foreign and preview-mismatched ids, and the security event only on mismatch (`:98-121`).
- **Feature fold order.** Registered row, route, behaved row, its route, declared server, then declared route: the user's statement is last (`behave-as.ts:147-155`). The metered drop and the uncarried drop are named in `refused` (`:156-181`).
- **`serverParams`.** Admitted only on `auth: endpoint` (`resolve-task.ts:376`).
- **Exhaustive tables.** `READER_FACTS`, `ADVERTISED`, `API_ADDRESS` and `WIRE_ADDRESS`, `TASK_METHOD`, `WIRE_DIAGNOSTICS`, `TASK_POSTURE`, `POSTURE_FACTS`, `PROVIDER_ERROR_RETRY`, `CHANNELS_OF_API`, `V4_FINISH_REASON`, `DATA_TYPES` and `STRUCTURED_VEHICLE_ROWS` are each total by `satisfies` or a mapped type. `ProviderError.classOf` and `carried()` are total over the detail fields by type.
- **Name comparisons.** The chunk has none on a wire, api, dialect, provider or model. Every branch reads `WIRE_DEFS`, `NATIVE_CHAT_DEFS`, `READER_FACTS` or a folded feature.
- **Tests.** `tests/inference/resolve/` (45 files) and `tests/inference/contract/` (7 files) cover availability, binding fold, preview, dtype refusal, route selection, effective knobs and error carriers. I found no untested contract invariant beyond F1, whose case table cannot see the hand predicate.

## Lockstep hazards

These are sites the compiler, lint and dependency rules cannot see, which drift when one side is edited. The umbrella item is 3748 ("Every pair of shape spellings is linked by the compiler under one written rule").

| # | Sides | What drifts and what breaks | Mechanical fix | Grade |
| - | - | - | - | - |
| L1 | `resolve/effective-knobs.ts:87-89` against `EFFECTIVE_KNOBS` (`packages/contracts/src/preset/index.ts:4453`) and `ResolvedSampling` (`contract/resolve.ts:61-72`) | The hand predicate body. A new knob compiles and then throws, and the preset effective read fails (F1, probed). | Derived `PLAIN_SAMPLERS` tuple plus a type-equality check | P3 |
| L2 | `connectionNotFoundMessage` (`resolve/resolve-task.ts:83-85`) against `ConnectionNotFoundError` (`packages/server/src/domain/connection/contract/errors.ts:65`), which hand-writes the same template | If the texts differ, the existence oracle Tier-3b §10.6 forbids returns. The literal in `tests/server/domain/connection/persistence/connections.int.test.ts:83,109` catches it today, but not by type. | The server builds its message from the one function (move it to `@orb/contracts/inference`, or a door export with its doc row) | P3 |
| L3 | `DEFAULT_EMBED_DTYPE` "q8" (`contract/embed-dtype.ts:7`) against `LOCAL_LIGHT_EMBED_DTYPE` `z.enum([...]).default("q8")` (`packages/server/src/foundation/env/record/index.ts:375`); `LocalLightWorkerOptions.embedDtype: string` (`contract/runtime.ts:87`) | Two defaults and a hand-written enum not typed against `DataType`. `resolveEmbedDtype` (`embed-dtype.ts:30-32`) silently maps any non-`DataType` string to q8 (standard 9). The env parse guards it today. | Type `embedDtype` as `DataType`; an exported dtype tuple the env enum reads; one default | P3 |
| L4 | `DETECTED_SERVERS` (`contract/runtime.ts:229`) against the built-in local-server rows (`packages/contracts/src/inference/builtin-providers.ts`) | A new local-server row is never offered as a detect answer and silently reads as the registered row | Derive the tuple from the rows that state a detect probe, or `satisfies` against a mapped table of probe rows | P3 |
| L5 | `endpointModelSchema.toolChoice` (`contract/runtime.ts:186-189`) and `upstreams.endpoints[].toolChoice` (`packages/contracts/src/inference/catalog.ts:79`) hand-list `required, named, none` against `TOOL_CHOICE_FORMS` (`packages/contracts/src/inference/features.ts:278`) and `ServerToolChoice` (`contract/capability.ts:24`) | A new form reaches neither schema. The inference copy fails `tsc` at `resolve/fact-fold.ts:319`. The upstream copy fails only where it reaches a `Record<ToolChoiceForm>`. | Build both object shapes from `TOOL_CHOICE_FORMS` (`z.object(Object.fromEntries(...))` typed by a mapped type) | P3 (partly caught) |
| L6 | `ANTHROPIC_EFFORTS` (`contract/compose.ts:107`) against the Agent SDK's and `@ai-sdk/anthropic`'s effort types | A level a vendor adds is never spelled; a removed one still compiles | `everyMember<SdkEffort>()` as `AGENT_SDK_TERMINAL_REASONS` does | P3 |
| L7 | `GOOGLE_UNLISTED_THINKING_LEVEL` comment (`contract/compose.ts:130-132`) pins vendor facts ("Gemini 4 refuses `minimal`; Gemini 3 and Carbon refuse `xhigh`") | A model fact in a contract comment, not a curated row. It goes stale silently when the curated Google rows change. | Cite the curated row (`capability/sources/curated/google.ts`) instead of the facts | P3 |
| L8 | `docs/law/inference-door-exports-detail.md` table against door runtime exports (`packages/inference/src/index.ts`) | `AGENT_SDK_PLUGIN_FILES` (`index.ts:37`, outside this chunk) has no row, against the doc's "add its row in the same change". The doc is a hand restatement. | A repo test that diffs the door's runtime exports against the table's export column | P3 |
| L9 | Tier-3b §10.2 hop list against `precedence.ts:121-123` | Law restates code and has drifted (F4) | Restate in the code's terms and cite `bindingTaskOf` | P3 |
| L10 | `SOLE_METHOD` (`contract/backend.ts:70`) typed `Partial<Record<Task, BackendMethod>>` | A new embedding task gets no sole method and no `tsc` prompt. Standard 1 says a `Partial<Record>` is not a total table. | A total `Record<Task, BackendMethod \| null>` | P3 |

Guarded, not hazards: `ProviderError.classOf` destructure (`errors.ts:167-186`, `satisfies` over the leftover keys), `carried()` (`-?` mapped total), `CHAT_BODY_KEY` (`wire-vocabulary.ts:37-43`, `satisfies` against the owner tables), `NO_LIST` (`reader-facts.ts:160`, typed `Omit<ReaderFacts, "listedId">`) and `endpointCatalogPrefix` against `endpointTokensPrefix` (refuted as draft 3 in the 2026-12-10 verdicts).

## Commands

- `pnpm test tests/inference/resolve/zz-r5-probe.int.test.ts`: exit 0; printed the S1 throw.
- `pnpm test tests/inference/resolve/zz-r5-knob.test.ts` (with the planted knob): exit 0; F1 throw confirmed.
- `pnpm typecheck packages/inference/tsconfig.json` (with the planted knob): exit 0. With the planted control: exit 2 at `effective-knobs.ts(148,14)`.
- All probes ran in a detached worktree at `d907c32e1e` under the session scratchpad. It was removed with `git worktree remove --force`, and main's `git status` is clean.
- `pnpm doc search` for "effective knob", "plain sampler", "port shapes re-export", "dtype", "connection not found", "door exports", "AGENT_SDK_PLUGIN_FILES" and "embed dtype". No item covers F1 to F4. 3748 is the umbrella for the lockstep list, and 4230 (local readiness) does not cover S1.

## Not verified

- I did not run the existing chunk suites at HEAD. The box was shared, so I ran only the probes.
- The whole-world typecheck for F1 was not run. Client or server tables keyed by `EffectiveKnob` may fail `tsc` elsewhere for the planted knob. F1 is about `effective-knobs.ts`, which the inference world proves blind.
- `capability/floor.ts` stage semantics (S3) belong to another chunk.
