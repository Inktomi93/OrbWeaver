# Pre-merge review: model-facts-batches-2026-12-10, client half

Verdict: not blocking as a set of P3s, but one P2 must go back before merge (F1), and the merge with main has two hunks where taking the branch side breaks main (A4: server-type CT, review-mirror) plus one semantic merge that does not conflict textually (params-deck "Model default" literal).

Scope: f7363b9e9f ead3a18711 137e933c22 51b5bb7eec 2c494f56e8 dc0005a0df f9b03d0ef1 c896565860 22e233e9ac, the content-dialog hunk of 7a28683c6e, the merge 72abb60b64, and the board commits d08423c0d5 and 55decaefe1 for client items. Every claim in commit messages and item Evidence was treated as unverified and re-derived. Probes ran in a throwaway worktree (`orbweaver-wt-cr-oc-client`, detached at the branch tip), every plant reverted with `git show HEAD:<path>`, tree clean at the end.

## Commands and results

| Command (branch worktree, CT_PORT=4791) | Result |
| - | - |
| `pnpm test:ct .../connection-editor-model-list.ct.tsx` (clean) | 1 passed |
| same, `fitsRows={true}` removed from `connection-editor-essential.tsx` | red: `Expected: < 122, Received: 384` |
| `pnpm test:ct .../add-connection-own-server.ct.tsx --grep "PROBE\|address refusal"` with a scratch probe of the List models read | 4 passed; probe log: after the move `url=https://other.example.com/v1 refusalShown=1 aria-invalid=true` |
| same probe with `baseUrlRefused` | after the move the dialog names `other.example.com` (admit offer), not `box.example.com` |
| same file `--grep "address refusal"`, detection `.catch` gate removed | red: moved case `Expected: 0, Received: 1` |
| `pnpm test:ct .../connection-editor-staged-facts.ct.tsx`, sleeping-key `unset` back to `NOT_SET` (the two-day review's F4 break) | green, 2 passed |
| `pnpm test:ct tests/ui/primitives/log-viewer/finished-list.ct.tsx`, `start === "head"` disabled in both places | red: 60-entry and 400-entry cases |
| `pnpm test:ct .../preset-readout-turn-warnings.ct.tsx`, `resolvedWarningText` back to the toast's `${title}. ${description}` | green, 5 passed |
| `pnpm test tests/client/features/chat/lib/warning-notice.test.ts`, same plant | red, 3 failed |
| `pnpm lint:eslint packages/client/src/components/content-dialog.tsx`, pre-fix version (= main's file) | red: 2x `orb/no-opaque-variant-spread` (besideClose) at 84:20 and 97:26 |
| same, branch version | exit 0 |
| `pnpm typecheck packages/client/tsconfig.json`, `besideClose: true` planted in `modal-host.tsx` titleProps | TS2353 refuses it |
| `pnpm typecheck packages/client/tsconfig.json tsconfig.tests-dom.json` (clean) | exit 0 |
| `pnpm lint:eslint` on every touched client src and test path | exit 0 |
| `pnpm exec biome check add-connection-provider-fields.tsx --diagnostic-level=error` | exit 0 |
| server-type CT clean, and with main's `connection-behaved-as.tsx` (voice `label`) | see A4 |
| `git merge-tree --write-tree --name-only main model-facts-batches-2026-12-10` | 13 conflicting files, tree d3a12f2ca0 |
| `git show --remerge-diff 72abb60b64` | 3 resolved conflicts, read below |
| `codegraph callers ModelPicker`, `codegraph callers resolvedWarningText`, confirmed with `rg` | editor is the only `fitsRows` caller; the readout is the only production caller of `resolvedWarningText` |

## A1. Items

| Item | For | Closing sha | Done clause | Verdict |
| - | - | - | - | - |
| 5208 | the readout's turn warnings speak in the past tense | 137e933c22, f9b03d0ef1 | each class has a present-tense readout sentence | MET, `packages/client/src/lib/adjustment-notice.ts:36-107`, exhaustive by `assertNever` |
| | | | a test asserts none contains a toast past-tense verb | MET, `tests/client/features/chat/lib/warning-notice.test.ts:214-256`, red on the toast-copy plant |
| | | | the readout CT shows one | NOT MET in substance: the CT's expected value is `warnings.map(resolvedWarningText)` (`preset-readout-turn-warnings.ct.tsx:76`) and its row is `effort_may_fill_output_cap`, whose text is the same in both tenses; green with the toast copy restored (F3) |
| 5211 | the readout's fallback tag has no reachable state | ead3a18711 | the unreachable words and their test are removed | MET: `CANDIDATE_TAG_WORDS` gone, readout line `readout-parts.tsx:224-236`; every `CONFLICT_ROW_IDS` row (`packages/contracts/src/inference/uncomposable.ts:11-27`) needs prefill, tools, a forced choice or a native format, which `composePresetTurn` never asks |
| 5212 | the llama.cpp tools refusal has no rendered check | 2c494f56e8 | a room offers a tool to a llama-cpp connection | MET by the reaction setting, not a corpus change (premise refuted with evidence, `reply-failure-notice.ct.tsx:770-787`) |
| | | | the CT shows the line, clicks the fix, asserts `applyServerFix` | MET, `reply-failure-notice.ct.tsx:792-795`, waits on the saved state before reading the recorder. Red claim not re-planted |
| 5215 | client tests from the two-day review pin what they claim | f7363b9e9f, c896565860, 22e233e9ac | each listed test turns red on the break the report planted | PARTIAL: finished-list red (planted), stale detection red (planted); staged-facts green on the report's F4 break (planted, F5) |
| | | | expected copy from production constants | PARTIAL: staged-facts reads the leaf table; staged-turn-notices adds hand-typed `"media"` and `"estimate"` (`staged-turn-notices.ct.tsx:52,54`, F6) |
| | | | review-mirror carries an unstaged deletion | MET on the branch, superseded by main (A4) |
| | | | a refusal for an earlier address cannot mark the current one | NOT MET: only the detection read is gated; the List models read is not (F1) |
| 5201 | add dialog and editor copy and form findings | 51b5bb7eec | key asked once | MET, `add-connection-provider-fields.tsx:381-411`, CT `add-connection-own-server.ct.tsx` key-once case |
| | | | URL help drops the repeated name | MET in copy, `add-connection-provider-fields.tsx:165`; inline literal (owner question, A2) |
| | | | two inputs with no description | MET for the reported empty state (both inputs no longer drawn) |
| | | | List models says what it waits for | MET, `draft-models-check.tsx:202-219`, CT asserts the accessible description |
| | | | model list open at rest | deferred to 5234, now closed there |
| | | | two meanings of Picked | MET, `credentials-names.ts` `BEHAVED_AS_LABELS.picked` |
| | | | "If you save:" and "Starts using the X protocol" | MET, `credentials-names.ts` `SERVER_TYPE_EDITOR_COPY`, `serverTypeStartsLine` |
| | | | `creditsReply` option shown as the raw id `openrouter` | NOT MET: the leaf's name changed, but the option and the value still print the raw id (F4) |
| | | | a rendered check shows none of them | PARTIAL: one new CT covers the key and List models; no rendered check of the rest |
| 5234 | the editor's model list pushes the form below the fold | dc0005a0df | one model shows without a tall empty list | MET, CT `connection-editor-model-list.ct.tsx:87`, red with the prop removed (384 vs < 122) |
| | | | a CT measures Name inside the first screen at phone width | MET, same CT line 88, viewport 390x844 |
| | | | the add dialog's picker still shows its list while choosing | MET by construction only: `fitsRows` defaults false and only `connection-editor-essential.tsx` passes it; no size assertion on the add dialog |
| 5203 | board evidence edit in 55decaefe1 | none | evidence only | the edit drops the wire-trace red-proof sentence and adds `variant-wire-logprobs.ct.tsx`, which exists; not a closure |

5214 is a server embeddings item (21ea8c1649), owned by the sibling inference reviewer.

## A2. Law and precedent

- `fitsRows` follows the character picker's precedent exactly (`character-picker.tsx:215` uses `maxHeight` when no `listSize`). Clean.
- The content-dialog omit is real and needed: main's own `content-dialog.tsx` fails `orb/no-opaque-variant-spread` today (pre-fix file is byte-equal to main's). Landing 7a28683c6e fixes a red on main.
- `previewAdjustmentText` is a second exhaustive switch over the adjustment kinds. Item 5208 asks for a second wording, so this is the ruled shape. But the file header `adjustment-notice.ts:1-3` still says the readout and the room read one wording "so a clamp or a drop is worded once"; that is now false (F7).
- Owner question, URL-help copy at `add-connection-provider-fields.tsx:165`: the house answer is a named constant in `credentials-names.ts` beside `OWN_SERVER_COPY` (no magic strings; the file's sibling copy lives there), it is now a template literal with no interpolation, and no test asserts it (owner ruling: no copy-string tests).
- Owner question, `axisCarriedLines` keeping its join private: both main's and the branch's readout CT rebuild `${COMPOSE_AXIS_LABELS.sampling}: ${AXIS_TRAIT_WORDS.sampling.stated}`, a copy of the join (Spine-Testing §9 "Call production; never copy it"). House answer: export the one-line builder from `packages/client/src/lib/compose-axis-words.ts`, exactly as `unsentSamplersLine` already is, call it from `readout-parts.tsx`, and have the CT call it. One home per concept; the test reads the production builder.
- Copy-string assertions added: `warning-notice.test.ts:209` (`"Temperature is kept"`) and `:299` (`"reasons at low"`), `staged-turn-notices.ct.tsx:52,54` (F6). The file header at `warning-notice.test.ts:3` now says the preview cases "spell the sentences they pin", which states the ruling breach.
- New door for a test: 22e233e9ac adds `MAX_OUTPUT_NAME` to `packages/client/src/lib/index.ts:135`. No production file imports it through the barrel (`adjustment-notice.ts:10` and `preset-names.ts:9` import `context-names.ts` directly). The CT then imports it through `#client/lib/index.ts` beside its existing `@orb/client/lib` import of the same module (`preset-readout-turn-warnings.ct.tsx:5,16`). See F8.

## A3. Planted breaks

| Claim | Plant (production) | Result |
| - | - | - |
| f7363b9e9f stale-address refusal | `draft-models-check.tsx:172` gate removed | red (claim holds) |
| f7363b9e9f, class of the same defect | List models read refusal released after the URL moved (scratch CT) | the new address is marked refused and offered for admission (F1) |
| dc0005a0df model list sizing | `fitsRows={true}` removed | red |
| 7a28683c6e content-dialog omit | omit removed: lint; `besideClose` planted on a caller: tsc | both refuse (claim holds) |
| 5215 finished-list | `start === "head"` disabled | red, both counts |
| 5215 staged-facts | sleeping-key `unset` back to `NOT_SET` | green (F5) |
| 5208 readout CT | `resolvedWarningText` back to toast copy | CT green (F3); node test red |

## A4. Merge with main

`git merge-tree` conflicts in my scope, and where both sides fixed one thing:

| File | Conflict | Take | Why |
| - | - | - | - |
| `draft-models-check.tsx:171` | same gate, operand order and comment differ | either (main) | semantically identical; neither gates the List models read (F1) |
| `params-deck.tsx:75` | imports | union: main's `APP_DEFAULT_LABEL, MODEL_DEFAULT_LABEL` plus the branch's `reasoningModeItems, reasoningModeLabel` | main deleted the local `MODEL_DEFAULT_LABEL`; the branch's `ReasoningModeField` uses it, so the branch-side import line fails `tsc` |
| `params-deck.tsx`, branch `ReasoningModeField` (auto-merged, no conflict) | `placeholder={resolved === undefined ? "Model default" : ...}` | rewrite to `MODEL_DEFAULT_LABEL` | main just removed this exact literal from `ThinkingDisplayField`; auto-merge reintroduces it |
| `scripts/review-mirror.py:309` | both fixed F11 | main | the branch line filters `inventory` before main's renamed `listed` assigns it; main also reports the skipped count (76be78e44b ruled this between two lanes already) |
| `add-connection-own-server.ct.tsx:418` | two versions of the stale-refusal pair; the branch also adds the 5201 key-once case | main's pair plus the branch's key-once test (and its imports) | main drives the real refusal through the resolver; the branch overrides `connection.draftCatalogModels` with a scripted `trpcError` (Spine-Testing §9, fixed payload). Add a List models case for F1 in the same file |
| `connection-editor-server-type.ct.tsx:114` | both replaced `MIN_VALUE_FONT_PX` | main | main's production change makes the detected line `voice="label"`; the branch asserts it at `text.body`. See the run below |
| `connection-editor-staged-facts.ct.tsx:44,74` | both rewrote the sleep/fee case | branch, including its credits-reply case | main weakened it to `toBeVisible()` and a `"0.01"` literal; the branch reads the leaf table. Neither catches F5 |
| `preset-readout-turn-warnings.ct.tsx:89` | both dropped the `axisCarriedLines` copy | main or branch, equivalent | both still rebuild the join (A2 owner question) |
| `finished-list.ct.tsx:11` | both put the 60 case under reduced motion | main's loop plus the branch's tail control and story `start` prop | the branch's tail control is the positive control; main's form covers both counts |
| `docs/work/README.md` | index | regenerate with `pnpm doc index` on main | generated file |

Merge 72abb60b64 resolutions: dropping 5224 from `tasks.md` and `README.md` is correct (5224 landed on main as 08fb3d526e). `staged-turn-notices.ct.tsx` kept main's `castId<ProviderId>("anthropic")` over the branch's `providerIdSchema.parse(OPENROUTER_PROVIDER_ID)`; both compile, but the branch form is the law-preferred one (castId's doc: "never to paper over a real type mismatch").

Server-type merge proof: the branch CT passes clean (3 passed); with main's `connection-behaved-as.tsx` (voice `label`) in place, the branch hunk goes red: `Expected: 15, Received: 13` on `connection-editor-detected`. Taking the branch side of this hunk puts a red CT on main.

## A5. Findings

### P2

F1. The List models read still marks a refusal for an address the draft has left. `packages/client/src/features/credentials/components/draft-models-check.tsx:138-143` (branch; main `:136-141`) calls `onUrlRefusal` with no staleness check, and `add-connection-form-body.tsx:181-184` takes the authority from the field's current value. Repro (scratch CT in the own-server file): Custom provider, URL `https://box.example.com/v1`, press List models, change the URL to `https://other.example.com/v1`, release a `connection_base_url_refused` refusal. Expected: nothing marked. Actual: the field is `aria-invalid`, the refusal shows, and the admit offer names `other.example.com`, a host that was never refused. Item 5215, commit f7363b9e9f (and main's cc0b0fc5d6) fixed only the detection read; the clause "a refusal for an earlier address cannot mark the current one refused" is unmet. Both instances share one cause: the refusal callback has no idea which address the read asked about.

### P3

F3. The readout CT cannot fail on 5208. `preset-readout-turn-warnings.ct.tsx:76` derives its expected value from `resolvedWarningText` (Spine-Testing §9 "State the expected value"), and the only row it renders reads the same in both tenses. Green with the toast copy restored. Item 5208, 137e933c22/c896565860.

F4. `creditsReply` still prints the raw id. `packages/client/src/lib/endpoint-feature-leaves.ts:350-358` gives the leaf a plain `{ kind: "enum", options: CREDITS_REPLIES }`, so `connection-fact-rows.tsx:365` (`edit.labelOf?.(option) ?? option`) lists `openrouter`. Siblings use `labelledEnum` plus `format: labelOf(...)` (`endpoint-feature-leaves.ts:404-418`). Code confirmed; the rendered option text was not captured. Item 5201, 51b5bb7eec.

F5. The staged-facts sleeping-key case is green on the break the review planted (`unset` back to `NOT_SET`), because it reads the expected text from the same leaf. 5215's "turns red on the break the report planted" is unmet for this file. A case that can fail must state the outcome: for example, that the sleeping-key row's text differs from the bare unset text the other rows show. Item 5215, f7363b9e9f.

F6. Copy-string assertions added: `staged-turn-notices.ct.tsx:52,54` (`"media"`, `"estimate"`), `warning-notice.test.ts:209,299`. Owner ruling: never add a copy assertion. Item 5215/5208.

F7. Stale header: `packages/client/src/lib/adjustment-notice.ts:1-3` says the readout and room share one wording. Item 5208, 137e933c22.

F8. Test-only door: `MAX_OUTPUT_NAME` export added to `packages/client/src/lib/index.ts:135` for one CT, and the CT imports one module by two specifiers. Item 5215, 22e233e9ac.

F9. The branch's server-type CT asserts the detected line at `text.body` (`connection-editor-server-type.ct.tsx:128-131`), which the UX review's P2-4 and main's 6cfc7d1870 put at the label step. Resolved by taking main's hunk (A4).

### Suspicions (not proven)

- `fitsRows` drops the `grow` variant's scroll chaining and fixed viewport, so the editor list resizes as search narrows it. Not measured.
- The preview sentences drop facts the room keeps: the banned-phrase cause (`adjustment-notice.ts:124-125`), the partial drop's cause and remedy, and the clamp's two windows. A product wording call, not a defect proven.

## Not covered

- Inference-half commits, including the client select in 1643ec22a6 beyond its merge interaction.
- Clean runs of `staged-turn-notices.ct.tsx` and `reply-failure-notice.ct.tsx`; the 5212 and staged-notices red claims were not re-planted.
- A rendered capture of the add dialog copy (ux-reviewer's surface).
- Whole-tree depcruise, knip and the full CT suite after a real merge.
