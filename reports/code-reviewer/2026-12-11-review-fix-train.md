# Review of the review-fix train (`965274bfb3..76be78e44b`)

Reviewer: code-reviewer, fresh context, 2026-12-11. Main was read-only (this file aside). Probes ran in a throwaway
worktree `.claude/worktrees/review-train-probe` (bootstrapped with `pnpm worktree:bootstrap`), which has been removed with
its branch. No lane verdict ("red first", "floor") was given weight. Each verdict below rests on a read or a run done here.

Commits: afcfefd34d (C F1/F13), 20eb102d84 (A), e10c743cd1 and 426d20b221 (C), 7781118a53 (B), cc0b0fc5d6 (D),
b433fb9c26, 0322aedec9 and a0b8cb1518 (E), merges 8864465e65..76be78e44b.

## Verdict

Not blocking for the security fix or the D68 revert; both hold, and their reds are real. One P2: slice A's "config paths
judge every pattern" (F2) still passes the exact historical pattern that blinded the OpenRouter firewall. The firewall
itself is now guarded by the new doors test, so the live hole is the general claim, not the firewall. Five P3s.

## A2: planted breaks (production source, probe worktree, named test)

| Claim | Break planted | Test | Result |
| - | - | - | - |
| B F1 delta hide | `executor.ts:195` `hidingReasoning(` removed | `tests/inference/roles/reasoning-hidden-display.int.test.ts` | RED: 2 reasoning deltas leaked; shown-display control green |
| B F1 result strip | `executor.ts:231` `return withoutReasoningText(req, result)` to `return result` | same | RED: `expected 'Weighing it. Checking.' to be ''` |
| B F1 provenance blank | `executor.ts:67` `[{ ...part, text: "" }]` to `[part]` | all of `tests/inference/roles/` (22 files, 219 tests) | GREEN: no test reaches it (N3) |
| C F1 torn-body tail | `capped-body.ts:59` `whole ? text :` to `whole \|\| tearDown !== null ? text :` | `reply-body-guard.test.ts`, `error-body-scrub.test.ts` | RED: 2 failed (reset and abort), `'{"echo":"auth straddle-secret-'` |
| C F13 cap test | `capped-body.ts` `if (out.length >= limit)` to `if (true)` | same | RED: 5 failed, incl. the multi-chunk under-cap case |
| D P2-1 D68 revert | `effortTaken` restored in `statedOnRoutes` (`preset/index.ts:807`) | `controls.test.ts`, `effective-knobs.test.ts`, `normalized-reasoning.test.ts` | RED: `expected { effort: 'high' } to not have property "effort"` |
| A F2 zero-match | firewall `from.path` set to the reviewer's `(catalogx\|capabilityx/sources/[^/]+)` | `tests/tooling/native-config-paths.test.ts` | RED |
| A F2 zero-match | firewall `from.path` set to the PRE-5133 pattern `(catalog\|capability/sources/[^/]+)/openrouter\.ts$` (97e97c9dfa's parent) | same | GREEN 3/3 (N1) |
| A F2 zero-match | `SUBPATH_INTERNALS` (a `to` path, `.dependency-cruiser.ts:200`) made fully stale (`^(?:zzstale/(?:...))`) | same | GREEN 3/3 (N1) |
| A F5 doors | firewall set to the pre-5133 pattern | `tests/tooling/native-inference-doors.test.ts` | RED: the catalog reader case fails, 17 pass |
| A F3 type test | plain-codes arm removed from `emittedWarningSchema`, `plainCodes` kept referenced | `pnpm typecheck tsconfig.node.json` | RED: only `emitted-warning-arms.test-d.ts(33,87)` ExpectNever |
| E F3 call matcher | `google/chat.ts:201` `servedTierNote(...)` call to `null` | `pnpm test:tools tests/tooling/inference-turn-steps.test.ts` | RED: `google answers servicePricing` |
| E F10 phone inset | `avatar-reach.ts` `px-avatar-reach` to `px-field` in both arms | `CT_PORT=4977 pnpm test:ct message-avatar-reach.ct.tsx -g "phone transcript inset"` | HEAD: 2 passed. Planted: 2 failed, `{row:10, composer:10}` vs 14 |

Every plant was restored before the next. Also run at HEAD: `pnpm test:tools` native-config-paths, native-inference-doors,
inference-turn-steps: 51/51 passed.

## A1: per-finding table

### Slice A (20eb102d84)

| F | Verdict | Evidence |
| - | - | - |
| F1 P2 stale row, runs nowhere | MET | `.dependency-cruiser.ts:1043` names `CHAT_TEMPLATE_ROLES_REFUSAL`; `lefthook.yml` repo-integrity lists the test; green at HEAD |
| F2 P2 regex paths skipped | PARTIAL | N1: a half-stale alternation (the historical shape) and every `to` path opening with `^(` still pass |
| F3 plain arm invisible | MET | plant above |
| F4 posture compare | MET | `plan/reasoning.ts:355-365` reads `reasoningOffUnstated`; `rg 'posture === "chat"' packages/inference/src`: 0 |
| F5 no planting tests | MET | 18 cases; historical firewall pattern turns one red |
| F6 widened Biome exemption | MET | removed from `policy.config.ts` and `biome.json` |
| F7 untyped keyword sets | MET | `wire-subset.ts:128-130` typed `Set<NodeKeyword>`; `anyOf` from `UNION_KEYWORDS` |

### Slice B (7781118a53)

| F | Verdict | Evidence |
| - | - | - |
| F1 P2 OR exclude ignored | MET for client and stored `reasoning`; see A4(a) and N2, N3 | plants above |
| F2 P2 clauses untested | MET (spot-checked) | `gemini-25-budget.int.test.ts` reads per-id ranges incl. Flash-Lite 512; header claims "says so" for the over-edge case but asserts no warning (minor) |
| F3 ghost dead | MET | `select-field.tsx:29` null value when a placeholder is given; carry clear item is `APP_DEFAULT_LABEL` |
| F4 three clear homes | MET | one `clear-item.ts`; `rg '"model-default"\|"Model default"' packages/client/src`: only the constant. Verbosity (`params-limits.tsx:394-399`) still has no clear item at all (outside F4's list) |
| F5 Gemini levels/ranges | MET bullet 1; refusal of bullets 2-3 sound (`google.ts` per-id `budgetRange` rows exist) | |
| F6 guessed-mode fold | MET | `advertised/openai-compat.ts:37-39,146` |
| F7 count-only assert | MET | `deepseek-state-round.suite.int.test.ts` reads `response_format` and no `tools` |
| F8 D41 text | MET | D41 states edge-move for defaults and gap-drop |
| F9 probe ids | MET | ids recorded in the audit report and the row cite |
| F10 landing shas | Refusal sound | items are landed and deleted; 426d20b221 already carries the corrected map for 5110/5111/5124 |
| F11 header | MET | `hosted-routers.ts:7-8` |
| F12 o3-pro two homes | Refusal sound in outcome, reason garbled | the lane says "breaking curated alone left OR green, so both are needed", which proves the opposite for OR. The real reason both stay: the curated row also states `mode`/`mandatory` and serves the direct id (`curated/openai.ts:164` prices `o3-pro`), and OR's advertised tier outranks curated, so the measured row restores the levels there. Second half (OpenAI matrix rows) not done and flagged by the lane |

### Slice C (afcfefd34d, e10c743cd1, 426d20b221)

| F | Verdict | Evidence |
| - | - | - |
| F1 torn tail (security) | MET | `capped-body.ts:39-59` keys the keep on `whole` (reader `done`); every early end drops the tail. Callers: `codegraph callers readCappedStream` = `tapResponse` (`fetch.ts:386`) and `readCapped` (`capped-body.ts:72`), confirmed by `rg` (2 call sites). The echo path reads the same text |
| F2 landing shas | MET by precedent | 426d20b221 is an empty commit whose message carries the map, as 661752d4c0 did |
| F3 weakened Google why | MET (not re-planted) | duplicate-why case added |
| F4 copied `bestGaveUp` | MET (not re-planted) | oracle states properties |
| F5 width probe | Refusal acceptable | header now states what it proves; the unreachable `probeWidth` branch (`embeddings/persistence/generation.ts:87-89`) is "reported" with no item text in a lane report on disk (the A/C lane report is absent). Owed: a board item (house rule: unreachable code gets figured out) |
| F6 sideGen rg clause | Refusal sound | item text is stale, 5175 F5 chose the fold |
| F7 positional read | MET | `wire-vocabulary.ts:48-51` |
| F8 default kind | MET | `readers/openrouter.ts:159` |
| F9 tuple | MET | `retry.ts:74-75` |
| F10 P2 D288 | MET | D288 bullet 2 states the give-up-signature tie |
| F11 inline union | MET | `server-refusals.ts:52` `Extract<ServerFactFix["kind"], ...>` |
| F12 count refusal copies | MET | `embeddingCountRefusal` (`openai-compat/embed.ts:60`) used by both |
| F13 cap/tear coverage | MET | plants above |

### Slice D (cc0b0fc5d6)

| F | Verdict | Evidence |
| - | - | - |
| P2-1 hidden effort sizes budget | MET | `preset/index.ts:807` uses `INTENT_CONTROLS.effort.states`; D68 now holds without amendment; plant red |
| P3-8 probe cite form | PARTIAL (N4) | the six new log rows in `model-matrix-openai-2.md:73-78` were reconstructed from the curated row's prose cite, not captured |
| P3-12 copy-string tests | PARTIAL (N5) | pricing-tier rows dropped their value assertion where a production `unset` table exists |
| P3-13 route row truthy | MET | `connection-explain.ct.tsx` asserts `declaredRouteLabel(...)` |
| P3-6, P3-10 | Refusals sound | no scoring responder in the corpus (lane files a corpus-gap item); 5175 item file deleted at landing |
| Others (P3-1..5, 7, 9, 11) | Not re-derived | read the diff only; rendered ones belong to ux-reviewer |

### Slice E (b433fb9c26, 0322aedec9, a0b8cb1518)

| F | Verdict | Evidence |
| - | - | - |
| F0 P2 review-mirror vs D333 | MET by amendment | D333 now keeps `scripts/review-mirror.py` as an ungated reading tool; `pnpm review-mirror` exists (`package.json:55`). A lane amended an active ruling; the orchestrator or owner should ratify it |
| F1 P2 Core-0 vs D367 | MET | Core-0 §4 now names D367's contracts home and marks the ports tier not yet built (5183) |
| F2 tier names | MET | Core-0 §4 states the ruled seven tiers and the upward implement edge |
| F3 matcher | MET | plant above. It now counts any call expression whose identifier or property name matches, so a call inside an uncalled helper still counts (narrower gap than before) |
| F4 undefined leg | MET | `tokens.ts` answers each item beside its word; all three sites |
| F5, F6 review-mirror | MET (read) | `review-mirror.py:309-311` skips index entries missing on disk |
| F7 Gemini doc | MET | `google-gemini-api-surface.md:464` |
| F9 D11 | MET | D11 rests on the token ramp |
| F10 phone inset | MET | law states 14px and its source; CT green at HEAD, red at 10px |
| F12 history comments | MET | `rg` for dates and "hard way" in `review-mirror.py` and `check.ts`: 0 |
| F8, F11, F13 | Refusals sound | F8: the rule is built as `ui-satellite-seals-${name}` (`.dependency-cruiser.ts:368-385`, `name: "virtual"`), so it exists; F11: 5210 owns it; F13: backticks balanced at HEAD |

## A4: specific risks

(a) Executor reasoning drop.
- Client: no reasoning delta leaves the executor (plant red). Stored `reasoning` is `""` (plant red), and `provider-bridge.ts:175` stores what the executor returns.
- Logs: the durable observer (`turn-finish.ts:30`) sees the unstripped result before the executor strips it. It persists only usage fields (`generation-observation.ts:363-377`), so no text lands.
- Replay columns: the hidden text still persists. OpenRouter `reasoning_details` keep the vendor text in `message_variants.reasoning_parts` and in the content-signature tool provenance. No client surface reads them (`rg` over `packages/client/src` and `packages/ui/src`: 0), and `VariantWireView` (`contracts/src/chat/assemble.ts:665`) carries none. The opt-in debug wire capture holds the raw stream by design.
- Keeping `reasoning_details` intact is correct: OpenRouter's Claude replay hands back the signed detail list, and a blanked `part.text` does not enter that converter.
- Text-replay routes (`measured/openrouter.ts:143-152`) lose their replayed text under a hide. Where the upstream honours `exclude`, they would get nothing back anyway, so the drop matches the honoured wire.
- Defects: N2 and N3.

(b) Tokenize change (0322aedec9). The verdicts are unchanged: a bare failure keeps its own reason, a spaced failure keeps its own, and the kept test is unchanged. Output order is restored by sorting on phrase order. Request shape: a cold cache now makes two sequential rounds, and a phrase whose bare form failed sends no spaced request. That is fewer requests in the failure case and one extra round-trip of latency on a cold miss. No response is interpreted differently. Safe. No test asserts the skipped spaced ask; the lane's control is the existing 101 cases.

(c) Deleted `effective-knobs.test.ts` case: justified. It asserted the reverted behaviour, and run at HEAD it fails (`expected { mode: 'budget', enabled: false ... }`). Note the consequence on a synthetic budget-only capability: a hidden stored effort no longer turns thinking on, so `{}` resolves to off. That is D68's rule ("never affects a generation"). The visible budget knob remains the way to turn it on. The lane's replacement case lives in `anthropic-matrix-facts.int.test.ts`.

(d) Refusals: all sound except that B F12's stated reason is wrong (the outcome is right) and C F5 owes a board item. See the tables above.

## New findings

### N1 (P2) The config-path check still passes the pattern shape that blinded the firewall, and exempts every `to` group pattern

- `tests/tooling/native-config-paths.test.ts:208-217` judges a pattern stale only when it matches no tracked file. An alternation with one dead branch still matches through the live one.
- The pre-5133 firewall pattern `${INFERENCE}(catalog|capability/sources/[^/]+)/openrouter\.ts$` is exactly that shape: catalog was dead, capability was live. Planted, it passes 3/3.
- `MODULE_SPECIFIER` (`:198`) is `node_modules|^\^\(\??:?(?:node:)?|...`. Its middle branch matches any `to` pattern that opens with `^(` or `^(?:`, so repo-path `to` patterns such as `SUBPATH_INTERNALS` (`.dependency-cruiser.ts:200,2893`) are never judged. A fully stale `SUBPATH_INTERNALS` passes 3/3.
- Effect: the commit's claim that "every rule path pattern must match a tracked file" is false for both shapes. The firewall's own history is now caught by `native-inference-doors.test.ts`, but no other alternation rule has a planting test.
- Fix shape: split top-level alternations and judge each branch. Narrow the module-specifier exemption to `(node:)?` builtin lists.

### N2 (P3) A hide the route does not take still hides, under a warning that says it was ignored

- `executor.ts:54,61` keys on the stated `req.params.thinkingDisplay`, not the resolved display.
- Producer: `statedOnRoutes` keeps the display on a connection where any route takes it (`controls.ts:126`, a per-knob test). The route the turn is sent on can lack `omitted`, for example an OpenRouter Responses route chosen by `bestGaveUp`.
- Probe (copy of the hidden-display test with `displayModes: ["summarized"]`): the body carries no `exclude`, and the turn emits `display_dropped` "thinkingDisplay "omitted" ignored: model does not support it". Yet the reasoning is `""` and no reasoning delta leaves the executor.
- The user's wish (hidden) is honoured, but the warning and the readout state the opposite. The cause is a stated-versus-resolved split; one fix covers it: either key the drop on the resolved display or stop emitting the drop warning when the executor hides.
- Rendered effect goes to ux-reviewer.

### N3 (P3) The provenance branch of the strip has no test

`executor.ts:67` (`part.meta === undefined ? [] : [{ ...part, text: "" }]`): replacing it with `[part]`, which keeps the hidden text on every signed part, leaves all 219 tests in `tests/inference/roles/` green. The new test's fixture streams bare `reasoning` with no `reasoning_details`, so `reasoningParts` is empty and never reaches the branch. The lane's own claim ("provenance parts keep their replay data, text blanked") is unproven. A case with an OpenRouter `reasoning_details` stream (signed Claude shape) would close it.

### N4 (P3) Probe log rows minted from a prose cite

- `docs/law/model-matrix-openai-2.md:73-78` adds six JSONL rows in the house capture form, e.g. `{"probe":"nanogpt-chat-tools-129-gpt-4o","status":400,"code":"too_many_tools"}`.
- The slice D lane report says they "carry status and code from the curated row's cite ... with no request ids, because none were kept". `rg` finds the names nowhere else.
- The sibling rows carry request ids. These read as captures and are not. The only true record is the dated prose cite at `curated/openai.ts:342`.
- Either mark them as reconstructed from that cite or re-probe and record ids. Slice D P3-8 is met in name only.

### N5 (P3) Pricing-tier test dropped its unset assertions where a production home exists

- `tests/client/features/credentials/lib/connection-pricing-tiers.test.ts`: the threshold and pricing rows now assert only `overridden: false`, and the sleeping-key row the same. A row that rendered `"0"` or `""` for an unset leaf passes.
- The unset words have production homes: `NOT_SET` and per-leaf `unset` in `packages/client/src/lib/endpoint-feature-leaves.ts:100,142-160`. Spine-Testing §9 asks the test to import them, not to drop the check.

## Suspicions (not confirmed)

- `gemini-25-budget.int.test.ts:1-2` says an outside budget "is moved to the nearest edge and says so", but no case asserts the clamp warning.
- The new turn-step matcher (`inference-turn-steps.test.ts:239-254`) counts property-access calls by member name alone, so an unrelated `x.foldTap()` or a call in a dead local helper satisfies a step.
- Verbosity (`params-limits.tsx:394-399`) cannot be cleared back to the model default once set. This is the 5150 class, not named in F4.

## Not covered

- CTs for B F3 (ghost) and the slice D client P3s; rendered effects go to ux-reviewer.
- Re-plants for C F3, F4 and the B F2 per-clause cases beyond the Gemini file read.
- Live vendor probes (no key use this session).
- Whole-tree typecheck, depcruise, ESLint and knip: orchestrator and CI. I ran `pnpm typecheck tsconfig.node.json` only with a plant in place (it failed only on the planted line).
- The merge 76be78e44b resolution: I read HEAD's `review-mirror.py` deletion handling (slice E's version); slice D's red was not re-run against it.
