# OC branch merge and review fixes: 034110cacb, 0c6f3274c6, 3ac8b4986f, 7af4e449ba

Verdict: blocking on one P2 (N1). The merge resolutions are correct and revert nothing from the review-fix train. Every planted break I tried went red. One instance of the F1 defect class is still open: the save path marks a refusal on an address the draft has left, so 5215's `Closes:` clause is still unmet. Two P3s.

I gave the lane's report no weight. Every verdict below comes from a run in this session, in a throwaway worktree at 7af4e449ba (`orbweaver-wt-cr-ocfix`, bootstrapped with `pnpm worktree:bootstrap`). I ran every plant and probe there, restored each file from content saved in Python (never `git checkout`), confirmed a clean `git status` after each script, and then removed the worktree.

## Commands and results

| Command | Result |
| - | - |
| `git show --remerge-diff 034110cacb` | 14 conflicted paths, read hunk by hunk (A1) |
| `git diff --stat 35f79e0f6f 034110cacb` for each "take main" path | route-choice, inference-turn-steps, review-mirror and server-type CT are byte-equal to main |
| Reverse-apply of `git diff <base> <parent> -- f` onto the merged file, for each of the 21 files both sides touched (script `chk/check.py`) | Main's and the branch's patches are fully present in all 7 auto-merged overlap files. The only failures are the 14 conflicted paths, which I read by hand. |
| The same check at 7af4e449ba for all 141 files main's side changed (`chk/check2.py`) | Only the conflicted paths fail, plus `custom-endpoints/design.md`, which is a script artefact: the file is absent at the head, as main deleted it |
| Files that differ between merge and main but that the branch never touched, and the reverse | none, both directions |
| `pnpm test` on 12 suites (service-tier google and openai-compat, reply-reshape and reply-reshape-carry, chat-wire, reasoning.int, provider-rows x2, corpus-fixture-freshness and schema, warning-notice, compose-axis-words) | 140/140 |
| `pnpm test` on body-shaping, error-body-scrub, space-facts-preview, route-choice and `tests/contracts` | 868/868 (103 files) |
| `CT_PORT=4797 pnpm test:ct` on own-server, staged-facts, readout turn-warnings, staged-turn-notices, server-type and finished-list | 37 passed |
| Own-server stale-refusal cases `--repeat-each=4` | 16/16 |
| Node plants N1 to N3 and CT plants C1 to C4 (`cr-ocfix-plants.py`) | all red on the intended assertion (A2) |
| Save-path probe (`cr-ocfix-probe-save.py`, a scratch CT appended and then removed) | defect reproduced (N1) |
| `git merge-tree --write-tree main 7af4e449ba` | conflicts only in `docs/plans/model-facts/tasks.md` and `docs/work/README.md`, which are generated |
| `codegraph callers servedTierWarning` | "not found": main's index does not hold the symbol. Callers come from `rg` instead: `anthropic-messages/iterations.ts:76`, `google/chat.ts:64`, `openai-compat/service-tier.ts:19` |

I ran no typecheck, eslint or depcruise, because the brief limits me to targeted test and test:ct runs. The lane reports all three; I did not re-derive them.

## A1. Merge resolutions

| Path | Reviewers' resolution | Committed | Verdict |
| - | - | - | - |
| `contracts/.../capability/embedding.ts` | main's labels with the branch's markup-free reasons | the same; `takesInputType` and `inputTypes` carry both | MET |
| `contracts/.../embed-space-facts.ts` | both imports | `ENCODER_IDENTITY_NO_API` plus `embedLeafLabel, embedLeafReason` | MET |
| `tests/inference/route/route-choice.int.test.ts` | main's | byte-equal to main; `giveUpPickBroken` and the whole-route ranking check are kept | MET |
| `tests/tooling/inference-turn-steps.test.ts` | main's | byte-equal to main | MET |
| `scripts/review-mirror.py` | main's | byte-equal to main | MET |
| `draft-models-check.tsx` | either (main) | main's hunk | MET |
| `params-deck.tsx` | union of imports; placeholder `MODEL_DEFAULT_LABEL` | main's preset-names line plus the branch's preset-nav block; placeholder rewritten. No `"Model default"` literal is left in `packages/client/src` outside `preset-names.ts:27` | MET |
| `add-connection-own-server.ct.tsx` | main's pair plus the branch's key-once test | the same; the branch's `trpcError`/`trpcHold` pair and its imports are dropped | MET |
| `connection-editor-server-type.ct.tsx` | main's | byte-equal to main (label-step assertion) | MET |
| `connection-editor-staged-facts.ct.tsx` | branch's, with the credits-reply case | the branch's | MET |
| `preset-readout-turn-warnings.ct.tsx` | either | main's hunk; 3ac8b4986f then moves it to `axisCarriedLine` | MET |
| `finished-list.ct.tsx` | main's loop plus the branch's tail control | one reduced-motion describe holding the tail control and the 60/400 loop | MET |
| `docs/plans/model-facts/tasks.md`, `docs/work/README.md` | regenerate | joined by hand; 7af4e449ba fixes the 5234 order. `pnpm doc index` is still owed, and the re-merge with current main conflicts on both again | MET, regeneration owed |

Named main-side fixes, checked at 7af4e449ba:

- Reasoning hide: `packages/inference/src/roles/executor.ts` is byte-equal to main. The `reasoning.ts`, `chat-wire.int` and `reasoning.int` hunks from 7781118a53 and ac1c3be94c reverse-apply cleanly, so they are all present.
- D68 revert: `preset/index.ts:811` reads `INTENT_CONTROLS.effort.states`, and `effortTaken` is absent. The branch only adds `reasoningMode` (`:652`, `:4394`).
- Capped-body tear drop (afcfefd34d), phone-inset CT (a0b8cb1518), dependency-cruiser config-path test (6218e7e1c4, 20eb102d84), and `connection-behaved-as.tsx` label voice: every file they touch is byte-equal to main.
- Silent semantic reverts in auto-merged files: none found. The reverse-apply check holds for both parents on all 7 auto-merged overlap files, and those suites pass (868 and 140 above).

## A2. Findings' fixes

| Finding | Verdict | Evidence |
| - | - | - |
| Client F1 (P2): List models stale refusal | MET for List models | `draft-models-check.tsx:121,131,146`. Plant C1 (gate removed) turns red: moved case `Expected: false, Received: true`. The class is not closed: see N1 |
| Client F3: readout CT cannot fail | MET | `preset-readout-turn-warnings.ct.tsx:78-85`. Plant C4 (`adjustment-notice.ts:54` given the toast copy) turns red on the `not.toContainText` line |
| Client F4: `creditsReply` raw id | MET | `endpoint-feature-leaves.ts:97,356-357`. Plant C3 (plain enum, no format) turns red: received `openrouter` |
| Client F5: sleeping-key case green on its break | MET | `connection-editor-staged-facts.ct.tsx:75`. Plant C2 (`unset: "not set"`) turns red: received `not set` |
| Client F6: copy-string assertions | MET | `staged-turn-notices.ct.tsx:205-209` and `warning-notice.test.ts:242-243,300-301`; the remaining `"Temperature was kept"` at `:206` predates this change (on main). The file header is now stale (N2) |
| Client F7: stale adjustment-notice header | MET | `adjustment-notice.ts:1-4` |
| Client F8: `MAX_OUTPUT_NAME` barrel door | MET | `lib/index.ts:136`. The CT reads `PRESET_MAX_OUTPUT_LABEL`, which is `= MAX_OUTPUT_NAME` (`preset-names.ts:313`), so it names the same string as production |
| Client F9: server-type text.body | MET | main's hunk taken |
| Inference F1: ungated served-tier note | MET | `wire/served-tier.ts:13-14`; Anthropic `builtin-providers.ts:183`, Google route `:55`. Plant N1 (`?? "standard"`) turns red on the router case in chat-wire and the Gemini relay. Plant N1b (Anthropic row's tier removed) turns red on the first-party priority case. Plant N1c (Google route's tier removed) turns red on both first-party Google cases |
| Inference F2: response-map usage drop | MET | `language-model/fetch.ts:133-140`. Plant N2 (carry removed) fails 5 cases. Plant N2b (carry spread after the mapped totals) fails the "mapped path still wins" case |
| Inference F3: duplicated literals | MET | `SYSTEM_FINGERPRINT_WIRE_KEY` lives only in `contract/wire-vocabulary.ts:78`; `STANDARD_TIER` lives only in `builtin-providers.ts:25`. `rg '"standard"'` over the backends finds only `extras.ts:22`, which is the speed enum and unrelated |
| Inference F4: unstated-effort case cannot fail | MET | `reasoning.int.test.ts:334-343`. Plant N3 (`args.effortAsked` removed at `reasoning.ts:910`) turns red |
| Inference F5: matrix has no mode axis | MET | `model-matrix-openai.md` "Execution mode" table; both probe ids match `reports/inference-reasoning-audit/2026-12-08-verified.md:246`; G17 is marked UNPROBED (S1 stays open) |

The three named plants:

- List models stale gate: red.
- Served-tier gate: red, on both the router-silent and the first-party-warns sides.
- Usage-field keep: red.

## A3. Shortcut hunt

- No `as` casts, `any`, suppressions, `@ts-`, `castId`, TODO or FIXME are added in `git diff 034110cacb 7af4e449ba` or in the remerge resolutions.
- Test-only exports:
  - `CREDITS_REPLY_LABELS` is exported and imported by one CT outside its own file. It is a module export, not a barrel or package door, and it matches the sibling `PROVIDER_ITEM_REPLAY_LABELS` (`connection-editor-own-server-rows.ct.tsx:47`). Not a finding.
  - `axisCarriedLine` goes through the `lib/index.ts` barrel, which production reads (`readout-parts.tsx:25` via `#lib`). Not a test-only door.
- No duplicated helpers. `addressKey` is derived beside `detectKey` and reused by it (`draft-models-check.tsx:121-123`).

## A4. Owner rulings

| Ruling | Verdict | Evidence |
| - | - | - |
| URL-help copy is a named constant with no text test | MET | `credentials-names.ts:520-522`, used at `add-connection-provider-fields.tsx:166`. `rg "We add /v1\|usually listens\|SERVER_URL_HELP" tests packages` finds only the two production lines |
| The `axisCarriedLines` join is one exported builder that both readout-parts and the CT call | MET | `compose-axis-words.ts:67-70`, called at `readout-parts.tsx:236` and `preset-readout-turn-warnings.ct.tsx:106` |

## A5. New findings

### N1 (P2): the save path still marks an address refusal on an address the draft has left

- **Where:** `packages/client/src/features/credentials/components/add-connection-form-body.tsx:284-288` calls `markUrlRefused(err)` with no staleness check.
- **Shared cause:** `markUrlRefused` (`:181-184`) takes the refused authority from `form.state.values.baseUrl` at the moment the refusal lands. The two read sites are now gated by `addressKey`/`detectKey`; the create mutation, the third caller, is not. The Server URL field is not disabled while a save is pending (`:420` only marks the submit button `loading`).
- **Repro:** a scratch CT in the own-server file, appended and then removed:
  1. Custom provider, URL `https://box.example.com/v1`, List models, pick the model, wait for detection.
  2. Make the resolver refuse, held on a gate.
  3. Press Add connection, then fill the URL with `https://other.example.com/v1`.
  4. Release the gate.
- **Expected:** nothing is marked on `other.example.com`.
- **Actual:**
  - `connection.create` answers `connection_base_url_refused` for `box.example.com:443`.
  - The field holds `https://other.example.com/v1` with `aria-invalid=true` and the error `"box.example.com:443" resolves to a private address this deployment does not admit.`
  - `setRefusedAuthority` is computed from the current value (`other.example.com`).
  - The control (no move) marks the field, as it should.
- **Effect:** item 5215's done clause, "a refusal for an earlier address cannot mark the current one refused", is still unmet for one entry point, yet c896565860 carries `Closes: 5215`. The client reviewer's F1 already named the shared cause. Fixing it in `markUrlRefused` (pass the address that was asked, and compare it there) would cover all three instances in one place.

### N2 (P3): `warning-notice.test.ts` header still says the preview cases spell their sentences

- `tests/client/features/chat/lib/warning-notice.test.ts:3` reads "the preview cases spell the sentences they pin".
- After 3ac8b4986f the preview cases at `:240-243` and `:296-301` assert labels and data, not sentences.
- This is the same stale-header class as F7, which the lane fixed in `adjustment-notice.ts` but not here.

### N3 (P3): the stale-refusal CTs move to the same host, for which the host-level refusal still holds

- `add-connection-own-server.ct.tsx:441` and `:463` move the URL to `https://box.example.com/elsewhere/v1`. The refusal (`"box.example.com:443" resolves to a private address`) is true of that URL too, so the "moved" outcome the cases call wrong is factually right for that input.
- The cases still fail without the gate (plant C1), so they are not decoration. They just do not show the user-visible harm: a different host marked with, and offered for admission under, another host's refusal.
- The original review probe used `other.example.com`. Using a different host in the moved case would assert the actual defect. This applies to main's detection pair as well.

### Suspicions (not proven)

- **S-a:** `reshapedUsage` now spreads the reply's whole `usage` (`fetch.ts:135`).
  - A response-mapped server that reports Anthropic-shaped usage (`input_tokens` excluding cache reads, plus `cache_read_input_tokens`) with `promptTokensPath: usage.input_tokens` would have the cache reads subtracted from a total that never contained them (`openai-compat/usage.ts:9-11`: "Both count inside `prompt_tokens`").
  - That could drive `noCache` negative.
  - No such server is known and I made no probe.
- **S-b:** the new `reasoning.int` case's comment says "The catalog's own default is minimal", but the state is a connection-declared capability (`plan.fixtures.ts:52-58`), not a catalog row. This is wording only.
- **S-c:** the lane's survey ran no ast-grep counts (lane report line 6), which the lane skill requires. This is a process gap, and my own scans found no missed consumer.

## Owed to the orchestrator

- `pnpm doc index` (tasks.md and README.md). A re-merge with current main conflicts on both again.
- Whole-tree typecheck, eslint and depcruise were not re-run here.
