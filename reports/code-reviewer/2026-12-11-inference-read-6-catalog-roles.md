# Inference read 6: `catalog/` and `roles/`

Verdict: NOT YET, by one P2. A warm that a caller cancels is stored as a failure, and every caller in the next 10 s gets that failure back. Everything else is P3. The chunk is close.

Scope: all 22 files under `packages/inference/src/catalog/` and all 14 under `packages/inference/src/roles/`, at main `3be2b845b8`, each read in full. I also read in full `.claude/rules/inference.md`, `docs/law/inference-model-facts-detail.md`, `docs/law/inference-door-exports-detail.md`, `docs/law/Tier-3b-Providers.md` and `docs/law/inference-local-servers-detail.md`. ADRs cited in headers (D68, D79, D177, D292, D358, D372): I checked each through the law sections that quote them and did not open the ADR files themselves (see "Not verified").

## Survey

- Callers of `warmEndpoint`: `packages/inference/src/resolve/fact-warm.ts:46` only. The resolve wraps it in `abortableWait` (`packages/inference/src/resolve/resolve-task.ts:158`), so a caller's own abort is covered.
- Callers of `forcesToolRound` and `toForcedToolRoundRequest` (rg over `packages/server/src`): `packages/server/src/domain/rpg/tools/rounds/structured.ts:132,255`, `tool-round.ts:100`, `resync.ts:112`.
- Existing tests: `tests/inference/catalog/` (38 files) and `tests/inference/roles/` (25 files).

## Checks run

| Command | Result |
| - | - |
| `pnpm test tests/inference/catalog tests/inference/roles` | 56 files, 502 tests passed, exit 0 |
| scratch probe: `createMirror` plus `joinedWarms`, composed as `roles/catalog-warms.ts` composes them (node type-strip, scratchpad, deleted) | P2 reproduced (output below) |
| scratch probe: `listedPriceOf` and an open-`Record` lookup by key `constructor` (scratchpad, deleted) | P3-2 reproduced; the prototype-key case also reproduced (L8) |
| `pnpm doc search` for: held failure abort, warm cancelled, mirror amend snapshot, LM Studio, literouter cache price, mirror, lockstep | no matching item |

## Findings

### P2-1: a warm cancelled by its last waiter is stored as a failure and served to callers who did not cancel

- Where: `packages/inference/src/catalog/mirror.ts:170-174` (the catch in `warmOnce` holds every throw), with `packages/inference/src/catalog/joined-warm.ts:43-47` (the last waiter's abort aborts the warm's own signal).
- Who produces it: every joined warm in `packages/inference/src/roles/catalog-warms.ts`. These are `warmOpenRouterCatalog` (:148), `warmEndpoint` (:319), the agent-sdk warm (:360) and `warmDetect` (:389, :398). The resolve passes the caller's signal (`resolve/fact-warm.ts:46`). `tests/inference/catalog/http-warm-abort.int.test.ts` already shows that the request is aborted when the only caller leaves.
- What the law says: `FAILED_WARM_HOLD_MS` (`mirror.ts:22-24`) exists so that a burst shares "one wait on a dead server". A cancel is not a dead server. The `detectServer` contract (`catalog/detect.ts:117-118`) says a throw "leaves the caller's cache cold". The mirror breaks that: for 10 s it serves a held failure in place of a cold cache.
- Failure scenario: a user stops a turn or the connection editor while a cold mirror is fetching. Within 10 s the next resolve, from any user on that key, gets `{ ok: false, reason: "...aborted..." }` without dialling. The capability falls back to its estimated window. The OpenRouter or agent-sdk list shows `listed: false` with the cancel's text. A custom-openai connection reads as an undetected server.
- Probe output, against the healthy second fetch:
  - `first: rejected cancelled`
  - `second (no abort, server healthy): {"ok":false,"reason":"aborted by signal",...} fetches: 1`
  - `third (past hold): {"ok":true,"value":["model-a"]} fetches: 2`
- Shared cause and fix home: `holdFailure` does not ask why the fetch ended. One fix covers every mirror: do not hold the failure when the warm's own signal was aborted. That needs `warm` to know the signal, or the catch to check for a `ProviderError` of kind `aborted` raised by the warm's own cancel.
- Missing test: no case asserts that a call after a cancelled warm dials again.
- Classification: code confirmed, effect confirmed at the mirror and join layer. The resolve-level effect follows from the resolve reading `mirror.get()` and getting `null`. I did not run it end to end, because that needs a tree test file on a shared checkout.

### P3-1: `mirror.amend` writes the snapshot even when nothing changed

- Where: `packages/inference/src/catalog/mirror.ts:177-189`. The sibling `publish` (:129-134) compares bytes and skips the write when nothing changed. It says so explicitly: "neither rewrites the snapshot nor wakes what reads the store".
- Who produces it: `probeUnprobedModel` (`roles/catalog-warms.ts:208-209`). On llama.cpp, a kind probe that gets no answer returns `{}` (`catalog/readers/llama-cpp.ts:157-158`), so the amended row is byte-identical. The model stays unprobed by design, so every turn on that model probes again and writes the store again.
- Harm: one redundant snapshot-store write per turn while the server does not answer the probe. Low.

### P3-2: LiteRouter's cache-read price skips the plausibility gate that input and output pass

- Where: `packages/inference/src/catalog/endpoint-hosted.ts:55-71`. `input` and `output` go through `plausiblePerMillion`; `cache.read` and `cache.write` are spread raw. The producer is `catalog/readers/literouter.ts:158`, which passes `payg_usd_per_1m.cache_read` without a gate. NanoGPT's path is gated, because `perMillionOfThousand` calls `plausiblePerMillion`.
- Probe: `listedPriceOf(1, 2, { read: 1e9 })` gives `cacheReadPerMTok: 1000000000`, while `listedPriceOf(1e9, 2)` gives `undefined`.
- Failure scenario: a LiteRouter list error on `cache_read` prints a nonsense cost estimate on cached turns. That is the outcome `MAX_LISTED_USD_PER_TOKEN` (:36-38) exists to prevent.

### P3-3: the law states LM Studio's window as `max_context_length`; the code reads `loaded_context_length`

- `docs/law/inference-local-servers-detail.md:25` says: "`max_context_length`, the window the model supports."
- `packages/inference/src/catalog/readers/lm-studio.ts:55-68` says the running window is `loaded_context_length`, and `max_context_length` only clamps it as `contextTrained`.
- The doc is stale. Under the house rule, it gets amended in the change that moved the code.

## Lockstep hazards

These are things the compiler and the existing lint and dependency rules cannot see. Each drifts silently when one side is edited.

| # | Grade | Side A | Side B | What drifts, and what breaks | Mechanical fix |
| - | - | - | - | - | - |
| L1 | P3 | `catalog/detect.ts:82,83,85` (probe paths) and `:47,:76` (identity schemas) | `catalog/readers/koboldcpp.ts:10,49-50`, `readers/llama-cpp.ts:195,228`, `readers/lm-studio.ts:14,45` | The native paths `/api/extra/version`, `/props` and `/api/v0/models` are spelled in two files each. KoboldCpp's version answer and LM Studio's v0 list each have two schemas. A path or field fix on one side leaves detection probing the old route. Detection then answers `null` and the connection silently reads as a plain Custom row. `tests/inference/catalog/detect.test.ts:74-75` copies the literals a third time. | Export one path constant, plus the identity fields, from each server's reader module. `llama-cpp-props.ts` already does this for the `/props` schema. `detect.ts` and the tests import them (standard 8, "a key is spelled once"). |
| L2 | P3 | `docs/law/inference-local-servers-detail.md:13` (probe order) and `:24` (floors `0.5.0`, `2480`, `1.90`) | `catalog/detect.ts:81-87` (`PROBES` order); `readers/ollama.ts:47`, `readers/llama-cpp.ts:44`, `readers/koboldcpp.ts:27` | The law restates code values and order; P3-3 is one that has already drifted. The order also carries weight: KoboldCpp must come before llama.cpp because it serves `/props`. Only the KoboldCpp case in `detect.test.ts` holds that order. | Make the doc name the constants and `PROBES`, not their values. No checker can compare prose to code, so state the rule and claim none. |
| L3 | P3 | `roles/attachment-fit.ts:39-78` (`CONVERTER_TAKES`) and `:121-129` (`REFERENCE_KEY` `"openai"`, `"anthropic"`, `"google"`) | the `@ai-sdk/*` converters and factory default names in `node_modules` | The table restates SDK behavior and SDK provider names. After an SDK upgrade, a type the converter now throws on would still read `carried`, and the turn fails, against the fit's own promise. A renamed factory would make a file reference resolve to nothing. `tests/inference/roles/attachment-verdicts.int.test.ts` pins the table's own verdicts. Its header says `tests/inference/backends/wire/chat-request-witness.int.test.ts` covers the drivable converters against the wire body. It does not cover Ollama-native or the agent runtime, and nothing covers `REFERENCE_KEY`. | Add a per-converter contract case that runs the real SDK converter on each `CARRIED_ONLY_ATTACHMENT_TYPES` member, and one that sends a reference under `REFERENCE_KEY` and reads it back. |
| L4 | P3 | `roles/catalog-warms.ts:278-302` (`sources`, keyed by `CatalogSource`, its `probesModels`, and the comment pointing at `READER_FACTS`) | `resolve/reader-facts.ts:30-42` (`listsEndpointMirror`, keyed by `CatalogReader`) | Two tables over related unions must agree by hand. The `openrouter`, `agent-sdk` and `local-light` entries are there only for totality, and their safety rests on `listsEndpointMirror: false` in the other file. If someone flips one side, that source lists through the generic OpenAI list, and on `openrouter` it also probes models. | Fold `probesModels` and the warm source into one table keyed by `CatalogReader` beside `READER_FACTS`. Or type `sources` over the readers whose `listsEndpointMirror` is `true`, so an unreachable entry does not compile. |
| L5 | P3 | `catalog/detect.ts:142-149` (`READER_DETECTS`) | `packages/contracts/src/inference/wires.ts:39-46` (`CATALOG_READER_DEFS`), `resolve/reader-facts.ts` (`READER_FACTS`) | There are three per-`CatalogReader` fact tables. Each is total, so `tsc` catches a new member, but a reader's facts have three homes. AGENTS.md says a second copy of a shape is a defect. | Move `detects` into `CATALOG_READER_DEFS`, or into `READER_FACTS` if it should stay out of contracts. |
| L6 | P3 | `catalog/endpoint-hosted.ts:69-70` | `:60-61` | P3-2: the gate is applied to two of the four rate fields, and nothing makes a new field pass through it. | Give every rate one typed path through `plausiblePerMillion`, for example by mapping one record of rates through the gate. |
| L7 | P3 | `catalog/mirror.ts:177-189` (`amend`) | `:115-144` (`publish`) | P3-1: two write paths to one snapshot with different "unchanged" rules. | Share one `store(value, at)` step that does the bytes compare. |
| L8 | P3 | `catalog/readers/literouter.ts:20,75` (open `Record<string, …>` read by keys the vendor supplies) | LiteRouter's `variant` and `endpoints` keys | A prototype key resolves to an inherited member. Probe: a variant `constructor` gives a function, and the window becomes `NaN`. No vendor sends that key today, so the harm is theoretical. | Use `Object.hasOwn` before reading, or parse the key with `z.enum(Object.keys(...))` so the table is `satisfies Record<Variant, …>`. |

The following were checked and are clean. The total `Record`s keyed by unions: `MODEL_INFO_READERS`, `CHAT_API_PATHS`, `REFUSAL_TEXT`, `BACKEND_DEFS`, `CONVERTER_TAKES` keys and `OPENAI_COMPAT_API_CONVERTER`. The `assertNever` switches in `attachment-fit.ts:101-115,218-230` and `llama-cpp.ts:156-176`. OpenRouter's `RATE_KEYS` is index-typed against the row schema.

## Suspicions (not reported as findings)

- `roles/chat-rounds.ts:64-75`: `forcesToolRound` asks the selector without `chatTurnWithWords` or `withServerParamsOf`, while `executor.runChatTurn` (`roles/executor.ts:208-209`) expands both before it picks a route. If the word lists in a forced round's params change which route composes, the probe and the real round could disagree. The doc comment promises they agree. I did not find a params producer that makes them differ. Its only caller is rpg (`packages/server/src/domain/rpg/tools/rounds/structured.ts:255`).
- `roles/catalog-warms.ts:162-188`: a transient failure of the OpenRouter upstream read is kept for the life of the catalog row (up to a refresh). This is documented at :160-161, so it is not a finding. It is worth a ruling on whether a timeout should count.

## Refuted during the read

- OpenRouter catalog fetch has no deadline (`readers/openrouter.ts:398-406`): refuted. Every provider fetch goes through egress, which has a total default deadline (`packages/server/src/infra/network/egress.ts:1030-1043`).
- A caller's abort does not stop waiting on the late probe (`catalog-warms.ts:340`): refuted. The resolve races it under `abortableWait`.

## Not verified

- The ADR files D68, D79, D177, D292, D358 and D372 themselves. I checked the chunk only against the law sections that quote them.
- `pnpm lint:eslint` for `orb/no-route-identity-branch` over the chunk. I skipped it because the box is busy. Comparisons I read by hand (`provider.catalog === "builtin"`, `compatibility_type === "mlx"`) sit inside the server's own reader or compare catalog strategy, and depend on the rule's allowance table.
- P2-1 through a composed resolve. That needs a tree test, and I made no tree edits on a shared checkout.
