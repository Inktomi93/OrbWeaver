# sonnet residue: a step names its reasoning ask, and every compaction names its cut

Lane `sonnet-residue`, worktree `/home/inktomi/.local/share/opencode/worktree/4337ed/sonnet-residue`,
cut from `4c65823eb8` (4 commits behind main, none of this work's files touched by that gap).

Items: **4465** and **4466**, both P1. Both are the residue left after the 4485/4487/4490/4491/4467 batch:
the filed symptoms (19 steps at 45k, the 29k→3.7k collapse) were already gone on `main`, and each item's
Evidence paragraph named exactly what was still missing — for 4465, "a zero-reasoning step is not named in
the trace"; for 4466, "no named compaction record and no no-drop test". This lane lands those two proofs.
Neither filed symptom was re-litigated and no step-count claim is made.

## 4465 — the step record names what the turn asked

`reasoningChars` is a length and nothing more: zero means "the route answered with no reasoning" OR "nobody
asked", and the trace could not tell them apart.

- `packages/contracts/src/buddy/trace.ts:34` — `BUDDY_REASONING_ASKS = ["on", "off", "unset"]` as one
  importable tuple plus its inferred type, and `buddyStepRecordSchema.reasoning`
  (`packages/contracts/src/buddy/trace.ts:76`) is that enum, required.
- `packages/server/src/domain/buddy/verbs/loop.ts:490` — `reasoningAskOf(resolved.reasoning)` reads the
  funnel's own arm: `enabled` → `"on"`, else `offChosen === true` → `"off"`, else `"unset"`. It is the ask,
  not the backend's spelling, so a route that drops the knob (`effort_dropped`, see
  `compatibleReasoning`, `openai-compat/reasoning.ts:60-100`) still records what was asked and names the
  drop in the step's warnings.
- `packages/server/src/domain/buddy/verbs/loop.ts:524` — emitted on the same `resolveChat` result the knobs
  already use (`:516`), so the label and the knobs cannot disagree with the wire.

**Proof** — `tests/server/domain/buddy/verbs/build.int.test.ts:867`. One build root whose `bind` declares
`reasoning: { mode: "effort", enabled: true, effortLevels: [...] }`; three builds at buddy-preset effort
unset / `"none"` / `"high"`. All three steps record `reasoningChars: 0`; the asks read
`["unset", "off", "on"]` (`:898`), and `knobs.effort` reads absent / `none` / `high` (`:903-905`) so the
divergence is at the funnel, not only in a label beside it. The scripted edge never streams reasoning on any
route, which is the point: the same length, three different facts.

## 4466 — the compaction record names the cut

A `tokensIn` that falls between two steps had two readings and no name for either.

- `packages/contracts/src/buddy/trace.ts:144` — `buddyCompactionRecordSchema`: `kind: "compaction"`, the
  `step` ref both halves of the trace already share, `trigger` (`BUDDY_COMPACTION_TRIGGERS`, `:40` —
  `pre-turn` | `overflow-recovery`; manual is deliberately not a member), `throughSeq` (what was folded),
  `foldedTokens`/`keptTokens` (the record's own estimated size on each side of the cut), and the compaction
  turn's reported `tokensIn`/`tokensOut`. Added to the union (`:158`), so the exhaustive switch at
  `packages/server/src/domain/buddy/trace.ts:46` had to answer for it, and to the step view
  (`packages/contracts/src/buddy/trace.ts:205`, joined oldest-first at `packages/server/src/domain/buddy/trace.ts:114`).
- `packages/server/src/domain/buddy/substrate/context.ts:98` — `recordTokens` becomes exported
  `recordTokensOf`, the estimator the trim decision and the compaction point already weigh, so
  `foldedTokens`/`keptTokens` are the same quantity the decision used and never a provider's count.
- `packages/server/src/domain/buddy/verbs/loop.ts:239` — `compactSession` takes a discriminated
  `CompactionCause` (`:198`) instead of the boolean, so a trigger cannot be passed without the step that
  needed the room, and `manual` in the loop entry becomes `cause.trigger === "manual"` (`:273`). The trace
  row is recorded only after `appendLoopEntries` resolves (`:280`), so a cut that was not written is never
  announced; a refused compaction (`compaction-refused`) still gets no row, because it spent without cutting.
- The trigger reaches the compactor from the two call sites that know it: `compactFirst` (`:453`, via
  `StepFit`) and `recoverOverflow` (`:469`).

**Proof** — two builds in `tests/server/domain/buddy/verbs/build.int.test.ts`.
`:908` drives a pre-turn compaction (`setContextSize(20_000)`, a bash step reporting 17k, then a
compaction, a restatement and a done). It asserts the record exactly (`:937`): `trigger: "pre-turn"`,
`throughSeq: 3`, `tokensIn: 100`, and `foldedTokens > keptTokens` because three entries became one row
(`:950`). The no-unannounced-drop check is set-vs-set, not a count (`:930-935`): the steps whose `tokensIn`
fell and the steps carrying a compaction are the same set — one fall, on step 2, announced. The turn
survives in the record: the transcript's pre-compaction entries are `["user", "assistant", "tool"]`
(`:957`), the `throughSeq` equals the last of them (`:958`), and the user's own `"Say hi."` is still the
first entry (`:959`), while the send after the cut carries the summary's `nextStep` (`:960`).
`:963` drives the other trigger: a provider 400 whose message classifies as `context_overflow`, a
compaction, then the retried step. It asserts `trigger: "overflow-recovery"` on the same step ref as the
retried record (`:979`), and that step 1 carries none (`:983`).

## The simpler alternative, and why it lost

Two booleans, `requested` + `offChosen`, would also have distinguished the cases on the wire — and would
have made `{ requested: false, offChosen: true }` representable, a state the funnel cannot produce. The
enum costs one schema line and cannot encode the impossible pair.

## Flagged, not changed

- **Manual compaction files no trace row.** 4466's trigger list is `pre-turn` and `overflow-recovery`, and
  a manual compaction has no step and no build (the `compact` verb refuses while `runs.has` holds the
  session), so its only record is the loop entry, which keeps `manual: true`. If the owner wants manual
  cuts in the trace too, the record needs a nullable step ref and the union member to say so; that is a
  ruling, not an oversight.
- **`foldedTokens`/`keptTokens` are estimates; the neighbouring `tokensIn` are the provider's counts.** Both
  are deliberately on the same record because they answer different questions; they are not comparable
  numbers. The schema doc-comment on the record says so, and that sentence is the only place a reader is
  warned.
- **A record window can split a step from its compaction.** `readBuddyTrace` caps at the newest
  `BUDDY_TRACE_READ_DEFAULT` records (`packages/server/src/domain/buddy/trace.ts:68-80`), so a build past
  that cap can show a step whose compaction row fell out of the window. The step ref is what recovers it
  (raise `limit`), the same trade `commands`/`refusals`/`frames` already make; nothing in this change
  widens it.
- **Step counts were not touched and no claim is made about them.** 4465's original What also names a
  19-step round-trip count; that is the other half of the item and is not evidence this lane gathered.

## Floor

- `pnpm typecheck packages/server/tsconfig.json packages/contracts/tsconfig.json tsconfig.node.json tsconfig.tests-dom.json` — exit 0 (run twice: before and after the `StepFit` refactor).
- `pnpm test tests/server/domain/buddy` — 60 files, 418 passed. Then `pnpm test tests/server/domain/buddy tests/client/dev/agent-buddy` — 61 files, 421 passed (the client dev trace-read fixture, which builds `{ runId, records: [], steps: [] }`, is unaffected by the additive arms).
- `pnpm test tests/server/domain/buddy/verbs/build.int.test.ts` — 26 passed after the last edit.
- `pnpm lint:eslint:changed` — exit 0.
- `pnpm exec biome check <changed> --diagnostic-level=error` — clean.
- `pnpm depcruise` — no dependency violations (10625 modules, 70710 dependencies).

One environment prerequisite, not a code finding: `pnpm --filter @orb/showcase-plugins build` had to run
before the buddy suite, whose `fork.int.test.ts` requires the release-built `scene-chips` bundle
(`tests/support/node/showcase-bundle.ts:21`).
