# lt5: model-facts lint follow-ups (5260, 5263, 5265, 5267)

Branch `wt/agent-a27ae22252c572ab4`. Commits: `1ab7393c08` (A1-A3, `Closes: 5260, 5263, 5265`) and `412570a6d3` (A4, `Closes: 5267`). Tree clean after both commits.

## Survey

| Item | codegraph | ast-grep / scan |
| - | - | - |
| A1 5260 | not run as `codegraph_explore` on the rule (tooling rule read whole, 159 lines). Live sites came from the rule itself: `pnpm lint:eslint packages/inference/src packages/contracts/src/inference` with the wider rule found 8 sites | ast-grep not run; the rule's own lint run over both trees is the census (exit 1 with 8 findings, then exit 0) |
| A2 5263 | not run; rules read whole (`inference-http.ts` 245 lines, `vocabulary-literal.ts` 337, `inference-turn-steps.test.ts` 312) | `rg` for `HAND_BUILT_SCRUB_RESTRICTIONS` / `no-hand-built-scrub`: 4 files, all updated; `rg constantInitializer`: 6 files, signature kept |
| A3 5265 | `codegraph_callers resolveSideGenSampling` (44 callers, all server domain), `codegraph_callers sideGenChatRequest` (3) | script `lt5-scope-inventory.py` over the 57 tests that call `resolvedConfig`: 714 path literals (230 tracked files, 350 in real dirs, 134 in no dir); per-file classification of the 9 level-scope suites |
| A4 5267 | `codegraph_callers prefillFitFor` (6) | `rg prefillSuppressedByTools\|prefill_suppressed_by_tools` over packages and tests: 8 package sites, 9 test sites; `rg Object.values(WARNING_CODE)\|PROVIDER_ADJUSTMENT_KINDS\|CHAT_WARNING_CODES` for coupled suites: 4 test files, all run |

The survey falls short of the lane skill in one way: I ran no `codegraph_explore` or `codegraph_impact` per edited symbol, and no ast-grep pattern scan. The rules' own lint runs over the target trees served as the site census.

## A1 (5260): closed-union dispatch covers ternary chains and early-return runs

- `tooling/src/eslint/closed-union-dispatch.ts`: one rule, shared subject, union and sink readers. A ternary chain (head not itself an alternate, 2+ tests over one subject) needs a sink in its final alternate. A run of 2+ consecutive else-less `if (subject === lit)` statements whose consequent returns or throws (alone or last in its block) needs a sink statement right after the run. A run that ends its block has no sink. It is judged in every `BlockStatement` and `SwitchCase`.
- Red: 4 new refusal cases failed on the unmodified rule (`lt5-a1-red.txt`: 4 failed, 24 passed); green afterwards, 28/28. The 9 new pass cases include positive controls: a two-member union, a mixed test, a lone early return, different subjects, and non-returning ifs.
- Live sites fixed, each as a switch with `satisfies never`: `packages/contracts/src/inference/capability/facts.ts` (`specOf`), `capability/reads.ts` (`missingClauses`), `packages/inference/src/backends/agent-sdk/session/frames.ts` (`toSdkBlock`), `backends/local-light/tasks.ts` (`embedByKind`), `backends/openai-compat/image-embed.ts` (`toContents`), `backends/openai-compat/router-frames.ts` (`framesOf`, all 22 AI SDK part types listed), `catalog/readers/llama-cpp.ts` (`llamaCppModelFacts`, including `case undefined`), `plan/preset-carriage.ts` (`controlOnRoute`).
- Two comments claimed Biome calls every case of a switch over a derived union unreachable (`reads.ts`, `frames.ts`). Biome is clean on both switches, so the comments were deleted as false.
- Lint at zero: `pnpm lint:eslint packages/inference/src packages/contracts/src/inference` exit 0.

## A2 (5263): F2-F6

| Shape | Fix | Red (before) |
| - | - | - |
| F2 destructured tee side `const [, theirs] = res.body.tee()` | `stableBinding` (new in `static-values.ts`, `constantInitializer` now rides on it); an array-pattern binding hands on its initializer | red |
| F2 destructured body `const { body } = res` | object-pattern binding whose `body` key reads a Response | red |
| F2 `res.body.pipeTo(sink)` | `STREAM_DRAINS` = getReader, pipeTo | red |
| F3 sender `(url: URL, ...)` and `(request: Request)` | `isSender` accepts a first parameter that takes a string, `URL` or `Request` | red (both) |
| F4 scrubbed text in a const, then templated / as message / as cause | `orb/no-hand-built-scrub` is now an OrbRule (`handBuiltScrubRule`): the old selector set via `restrictionRule`, plus a judge on identifiers in those slots, followed through `stableBinding` to a scrub call; removed from `LOCAL_RESTRICTIONS` | red (3 cases) |
| F5 `"local-light" in table` | `readSlot` reads the keys of the right operand of `in` | red |
| F6 returned ternary of sends; `let` assigned a promise, returned later | `returnedCalls` descends through conditional, parentheses, `as`, `satisfies`, non-null, and follows declarations and `=` assignments | red (3 cases) |

- `lt5-a2-red.txt`: 12 failed, 207 passed. After the fix: 219/219. The new pass cases cover a Request's destructured body, a constant with no scrubbed text, a field that shares the constant's name, a string-keyed `in`, and a ternary whose every send is held.
- The step-table real-tree cells stayed green with the wider check, so no live site was unheld.
- Lint at zero across both inference trees and the changed tooling files.

## A3 (5265): moved inference code, scope assertions, repo-integrity

- Side-gen seal (`tests/tooling/eslint-side-gen-sampling.test.ts`): the fold files are found by what they declare (`declaringFile("resolveSideGenSampling" | "sideGenChatRequest" | "resolveChat", "packages/inference/src")`). The out-of-scope wire and curated files are found the same way. The planted literal is refused in all three fold files.
  - Old test on the current tree: 2 failed (`lt5-a3-sidegen-old.txt`).
  - Positive control: dropping `resolve` from the seal glob in `eslint.config.ts` fails 2 cases, then the file was restored byte-identical.
- Naming test: the new frames.ts site is the test's own planted `interface Wire { snake_key }`. frames.ts sits in an override that admits snake object-literal keys only, so the type key is refused; frames.ts's real code needs only the object keys (the Anthropic vocabulary its header says is minted there). Fixed in the test, not the policy: `keyOverrideFile()` reads `biome.json` for the first override admitting both snake object and type keys, checked by `trackedFile`. Green 3/3.
- Generalization: new `tests/tooling/_source-homes.ts`.
  - `trackedFile` throws for a path no tracked file holds. `declaringFile` finds the one tracked source that exports a name.
  - `scopePath` passes a probe path (a `probe` segment, stem or stem part) as written and sends every other path through `trackedFile`.
  - Applied in `eslint-rule-scope` (both level and option tables), `eslint-side-gen-sampling`, `eslint-client-channel-window` and `eslint-client-dom-locks`.
  - It caught a real stale row: `orb/scrubber-home` beside `chat/substrate/member-card.ts`, a file that no longer exists. Repointed to `participant-name.ts`.
  - Non-probe ghost paths were renamed as probes: `sync.ts` became `sync-probe.ts`, `list.ts` became `list-probe.ts`, `thing.ts` became `probe.ts`, `posture.test.ts` became `probe.test.ts`.
- `lefthook.yml` repo-integrity adds 5 tests. Runtimes from one run: `eslint-rule-scope` 6.4 s, `eslint-client-dom-locks` 7.4 s, `eslint-side-gen-sampling` 1.2 s, `eslint-client-channel-window` 0.7 s, `biome-naming-convention.int` 0.25 s. The whole 6-file run took 30.5 s wall, mostly import. The `pnpm test:tools` vs CI split is untouched.

## A4 (5267): the tools-on notice on a plain send

- Premise correction: the plain-send notice is not a mis-fired Continue path. `prefillVerdictOf` (`packages/server/src/domain/chat/engine/pipeline.ts`) deliberately raises a notice when tools stand down an authored tail prefill (the Marinara preset's assistant injection at depth 0). That is the recorded no-silent-vanish ruling (its doc comment, and the turn-teaching test "a folded turn that carries tools stands the tail prefill down and says so"). It reused the Continue code.
- Fix (old mechanism kept, symptom satisfied): a new `WARNING_CODE.tailPrefillSuppressedByTools` (`tail_prefill_suppressed_by_tools`) that the pipeline raises for the authored tail. A stamped Continue row keeps `prefill_suppressed_by_tools` from inference's compose row. The member threads through `PROVIDER_ADJUSTMENT_KINDS`, `STATED_DROPS`, the engine switch, `turn-warning-surface` and both copy switches in `adjustment-notice.ts`.
- New copy, for ux-reviewer:
  - Room notice title: "Tools were on, so the reply didn't start from your prefill".
  - Room notice description: "This turn also runs a tool, and a reply the model continues can't stop and call one at the same time. So the assistant prefill at the end of your prompt was sent as a finished message, and the model wrote a new reply."
  - Preview: "A reply the model continues can't also call a tool, so the assistant prefill at the end of your prompt goes as a finished message and the model writes a new reply."
- Proof:
  - Server: `turn-teaching.suite` and `core-rpg` now expect the tail code and not the Continue code. With the old code planted back in the pipeline, 2 cases failed (`lt5-a4-red.txt`). Restored, green.
  - CT: `turn-drops-notice.ct.tsx` "the tools-on notice after {a Continue with tools on | a plain send with tools on and a preset prefill} names Continue only when the turn was one", 2 passed (CT_PORT 3947). With `CHAT_CONTINUE_REPLY_NAME` planted into the tail copy, the plain-send case failed (expected false, received true). Restored.
  - The CT renders the notice per code; the server tests prove which code each turn raises. There is no CT that drives a real server turn into the room.
- `warning-notice.test.ts` caught my first preview line ("is sent as", past tense); reworded.

## Commands

| Command | Result |
| - | - |
| `pnpm test:tools` closed-union (before / after) | 4 failed / 28 passed |
| `pnpm test:tools` inference-http, vocabulary-literal, turn-steps (before / after) | 12 failed of 219 / 219 passed |
| `pnpm test:tools` side-gen, dom-locks, channel-window, rule-scope, naming | rule-scope red on the stale row, then 289 + 18 passed |
| final `pnpm test:tools` of all 9 changed suites on the clean tree | 536 passed |
| `pnpm lint:eslint packages/inference/src packages/contracts/src/inference` (+ changed tooling) | exit 0 |
| `pnpm lint:eslint:changed` | 35 files, exit 0 |
| `pnpm typecheck tooling/tsconfig.json tsconfig.node.json packages/inference/tsconfig.json packages/contracts/tsconfig.json` | exit 0 |
| `pnpm typecheck` contracts, inference, server, client, node, tests-dom, world-browser | exit 0 after the CT loop fix (Playwright has no `test.for`) |
| `pnpm test tests/inference tests/contracts/inference` | 328 files / 3407 tests passed; exit 1 only from the working-tree guard (my A4 edits made mid-run) |
| `pnpm test` turn-teaching, core-rpg, warning-notice, compose.int | 76 passed after the preview reword |
| `pnpm test` warnings.contract, corpus-library-views, unsupported-settings.suite, tests/contracts/chat | 131 passed |
| `CT_PORT=3947 pnpm test:ct turn-drops-notice.ct.tsx --grep "tools-on notice"` | 2 passed; red plant 1 failed |

Not run (orchestrator's): whole-tree `pnpm depcruise`, `pnpm lint:eslint:parts`, all-world typecheck, `pnpm knip`. The new `tests/tooling/_source-homes.ts` spawns `git`; depcruise should be clean, since it imports only `node:*`.

## Deferred and draft items

1. **Rule-scope suites still type real paths outside `scopePath`.**
   - What: `eslint-policy-configuration`, `eslint-raw-intrinsic-paint`, `eslint-viewer-visibility-parameter`, `native-token-scales` and `eslint-feature-classname` assert scope on hand-typed paths. Their probes use other names (`example.ts`, `other.tsx`, `features/a/control.tsx`, `native-token-control.tsx`). The 48 other `resolvedConfig` suites lint probe sources rather than assert scope.
   - Why: a moved real file still leaves a vacuous scope row there.
   - Done when: each scope read in those suites goes through `scopePath`, probes renamed to the probe convention, and each suite joins repo-integrity if it stays fast.
2. **A CT for the tools-on notice that runs a real turn.**
   - What: drive a plain send and a Continue through the composed root with tools on into the room, instead of scripting the warning frame.
   - Why: today the CT renders per code, and only the server suites prove which code each turn raises.
   - Done when: one CT shows the plain-send turn's real notice with no Continue wording.
   - This needs a corpus or testkit path that runs a tool-carrying turn in CT; report it as a gap if none exists.
3. **The closed-union rule does not judge a run of early `continue`/`break`** inside a loop over a closed union.
   - What: extend the exit set if such a site exists.
   - Why: it is the same silent-default class.
   - Done when: a rule test is red first and lint stays at zero. No live site was looked for.

## Flags

- A4 ruling fork (messaged mid-run): I kept the no-silent-vanish notice and gave it its own code. The alternative, suppressing the condition, would reverse the turn-teaching ruling.
- A3 fork (messaged mid-run): real table rows use `trackedFile` (fails loudly), not symbol lookups. Symbol derivation is used where the row is about code a rule guards (the side-gen seal).
- The new copy needs a ux-reviewer pass.
