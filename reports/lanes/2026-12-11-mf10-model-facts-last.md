# mf10: the last three model-facts items (5284, 5286, 5288)

Branch `wt/agent-a8b6611bebe6a71fe`, one commit `5b53e27343` on main `5ce0ca2f5c`. 44 files changed.

## Survey

- **A1 (5284), word-list description.**
  - CodeGraph: explore on the `word_lists` schema and the word-lists domain verbs; `codegraph callers` on `createWordListInputSchema`, `updateWordListInputSchema` and `wordListViewSchema`; `codegraph impact` on `WordListView` and `CanonicalWordList`.
  - ast-grep scan counts for A1: not run. The callers came from CodeGraph and `rg`.
- **A2 (5286), tools-on prefill door.**
  - CodeGraph explore on `prefillVerdictOf`, `createWarningSurface`, `settingsAdjustedOf` and `turn-warning-surface.ts`.
  - ast-grep over packages and tests, with 10137 tracked ts/tsx files:
    - `createWarningSurface($$$)`: 0 hits in ts, 1 in tsx (`chat-content.tsx`, the only composition site).
    - `settingsAdjustedOf($$$)`: 4 hits in ts (`engine.ts`, `adjustment-notice.ts`), 0 in tsx.
    - `$X.wordListId`, the sibling detail pattern: 4 hits in ts (`turn-warning-surface.ts`, `adjustment-notice.ts`, `settings-adjusted.ts`), 0 in tsx.
  - `rg` over the coupled literals found the suites listed under Checks.
- **A3 (5288), review test gaps.** CodeGraph explore on `relayLiveRoom`, `stripChatEventForMember`, `chatRoomSource`, `config-teacher.tsx` and `COMPILER_TOOLCHAIN_PACKAGES`. ast-grep: not run.

## A1: Word lists get a nullable description (5284)

**Built.**
- The schema column is `description: nulFreeText("description")`.
- Contracts: `wordListDescriptionSchema` (max 2000) is on the view and summary, and on create and update (`null` clears).
- `storedDescription` makes a blank description store as `null`.
- The serde header has an optional `description`, with no version bump: older readers strip unknown keys.
- Import of a shared single-list file carries the description onto a new list and never onto a list the owner already holds. Restore carries it.
- Client:
  - the library row subtitle shows the description;
  - the About panel shows it first;
  - the editor has a Description textarea.
- The three shipped lists each carry a description that ends with the shared "one of a set of three" line.

**Migration: main must generate it.**
- `pnpm --filter @orb/db exec drizzle-kit generate --name word-list-description --config=drizzle.config.ts`
- The SQL I used for the lane runs: ``ALTER TABLE `word_lists` ADD `description` text;``
- My first premise was wrong. `freshDb` pushes the live schema, but the CT corpus template boots through the migration chain. So the corpus-backed CTs (name-in-room, tools-on, word-list) failed until I added a throwaway `0066` SQL file and journal entry.
- That migration was deleted before the commit; `git status` was clean afterwards.
- `tests/support/node/db.int.test.ts` is red on the committed tree, with 4 push-versus-chain cases on `word_lists.description`. The same suite was green with the throwaway migration in place. It goes green once main generates the migration.

**Evidence.**
- `tests/server/domain/word-lists/verbs/description.int.test.ts` has 4 cases, all green:
  - write, change and clear;
  - the three shipped descriptions;
  - shared file versus a held list;
  - restore on another box.
- `tests/client/features/word-lists/surfaces/word-list-description.ct.tsx` has 3 cases, all green: the About tab through the real seam, the shipped rows plus About, and an editor round trip.

**Red proofs.**
- `pnpm test:mutation` on the A1 server lines: Killed 22. My own lines had two survivors:
  - `queries.ts:128` cond→false is equivalent, because drizzle ignores `undefined`.
  - The `bulk.ts` format check was equivalent, so I removed it.
- Hand plants on the server suite were all red:
  - `viewOf` → null: 4 cases failed.
  - summary → null: 3 failed.
  - restore insert: the restore case failed.
  - single import insert: the shared-file case failed.
  - serde `toWire` drop: restore and shared-file failed.
- Hand plants on the CT were all red, with exit 1:
  - The About panel without the description failed cases `:30` and `:48`.
  - The row subtitle reverted failed `:48` at line 62.
  - An editor save that drops the description failed `:71` at line 81.

## A2: the tools-on prefill notice opens the editor (5286)

**Design.** The coordinator approved it. One amendment is described below.

- The tail prefill can come from three places:
  - a preset section, which reaches the turn as `assembled.afterHistory`;
  - a chat injection: a persisted `chat_injections` row, the only `origin: "user"`;
  - lore, a persona or a card's note.
- `tail_prefill_suppressed_by_tools` therefore carries a closed detail `prefillHome: "preset" | "chat"`:
  - the tuple `PREFILL_HOMES` lives in `contracts/src/chat/adjusted-knobs.ts`;
  - `DETAIL_CODES` and the emitted arm carry it;
  - it is on both `bus.ts` shapes and is copied by `settingsAdjustedOf`.
- `prefillVerdictOf` sets the detail. The preset wins when both homes hold a prefill. Any other origin sets no detail, and so gets no door.
- Client: `prefillDoor` in `turn-warning-surface.ts` offers the door only to the host.
  - `preset` → "Open Prompt": the host's default preset in the Presets section, on its Prompt view.
  - `chat` → "Open Injections": This chat, with the new `CHAT_CONTEXT_SECTION_IDS.injections` section open.
- A member's notice has no door.

**Amendment: no section id on the wire.**
- The approved sketch carried `sectionId`. Two things blocked it:
  - The contracts cycle: `preset/index.ts` imports `inference/warnings.ts`.
  - The free-text rule in `.claude/rules/contracts-and-kit.md` ("A chat-bus event field carrying free text is a closed string-literal union"). A section key can be imported text, and the bus is the room's.
- So the door opens the Prompt view, where the section's row carries its tail-prefill mark. It does not select the row.
- A client lookup of the row would copy the depth rule from `injectionDepthFor`. I refused that.

**The Continue notice gets no door, as approved.** Its copy names no prefill to remove, and the row it continues is the verb itself. The item text groups the two notices together; that grouping was wrong.

**Evidence.** `tests/client/features/chat/components/tools-on-prefill-notices.ct.tsx` has 3 cases, all green:
- **Chat-injection case:**
  - the plain notice has no Continue and no Prompt door;
  - the Continue notice has no prefill door;
  - Open Injections lands on This chat with the injection text visible.
- **Preset-section case:** Open Prompt selects the Prompt tab, on the preset that holds the section.
- **Member case:** the notice has no door.

**Red proofs.** Six plants, all red with exit 1:

| Plant | Case that failed |
| - | - |
| Server names no home | chat `:155`, preset `:183` |
| Server swaps the two homes | chat `:158`, preset `:182` |
| Client gives a member the door | member `:206` |
| Client gives the Continue a prefill door | chat `:152` |
| The Injections door leaves the section closed | `:158` |
| The Prompt door opens Params | preset `:185` |

## A3: the review's test gaps (5288)

**F2.** A new case in `tests/server/domain/chat/verbs/turn-teaching.suite.int.test.ts`: a folded Continue over an authored tail prefill raises `prefillSuppressedByTools` and not `tailPrefillSuppressedByTools`. It is green. The plant failed only the new case, at `:579:23`.

**F5.**
- `@babel/core` is now in `COMPILER_TOOLCHAIN_PACKAGES` (`packages/client/vite.config.ts`).
- The new case in `tests/tooling/vite-compiler-cache-mode.int.test.ts` swaps in a bumped `@babel/core` through `module.registerHooks`. It proves that a cached module compiles again. `pnpm test:tools` passed 3 cases.
- The plant removed `@babel/core` from the list. It failed only the new case, at `:178:64`.

**F6.** The `WordListAboutTabStory` story renders the About tab through the real `config.about` seam. It is case 1 of `word-list-description.ct.tsx`. The plant removed `state.member?.about?.()` from `config-teacher.tsx` and failed cases `:30` and `:48`.

**F7.**
- `relayLiveRoom` in `live-room.fixtures.ts` now reads the viewer's own `stream.connect` and `stream.attach` socket, so a member's frames run `stripChatEventForMember`. It is an `AsyncDisposable` that waits for its pump to finish.
- The member case in `name-in-room-notice.ct.tsx` passes the member id.
- Proof, run in a HEAD scratch worktree with only the F7 files applied:
  - the new relay passed 3 of 3 runs;
  - a plant in `member-visibility.ts` that withholds `settings_adjusted` from members turned the member case red with the new relay;
  - the same plant stayed green with the old relay, which is the gap the review named.

**F3.** No test written. F3 waits for the text-encoding version-2 change, which carries it. I did not write this into the item's evidence, because the board is not mine to write. Please add it at landing.

**Moves made for F7 and A2.** These avoid a second copy of a shape:
- `sharedRoom` and `routeRoomAs` moved from `name-in-room-notice.ct.tsx` into `hosted-room.fixtures.ts`. The shell seed stays in the CT, because the fixture is Node-world.
- The preset editor reads moved from `turn-drops-notice.ct.tsx` into `PRESET_EDITOR_PROCEDURES` in the same fixture.
- `THIS_CHAT_PROCEDURES` in `regex-stop-room.fixtures.ts` is now exported. `rewrite-keep-correction.ct.tsx` still holds its own private copy; I did not touch it.

## Flake on pristine HEAD

- `name-in-room-notice.ct.tsx` flaked on pristine HEAD with the throwaway migration, red in 3 of 5 named whole-file runs:
  - The member case (`:165`, "a member reads that a word list held a ban…") failed twice.
  - The host's preset-phrases case ("…says so to the host, and where to remove it") failed once.
  - Each failure was the toast not being visible within 5 s.
- With the F7 relay (the member's own socket), it was green in 3 of 3 runs in the scratch worktree and 1 of 1 in the lane floor.
- That is not proof the flake is fixed, only that it was not seen in 4 runs. If it recurs, file it.

## Checks

| Command | Result |
| - | - |
| `pnpm typecheck` contracts, server and client tsconfigs | 0 |
| `pnpm typecheck tsconfig.node.json` | 0 |
| `pnpm typecheck tsconfig.tests-dom.json` | 0 |
| `pnpm typecheck tsconfig.tests-iso.json` | 0 |
| `pnpm test tests/contracts tests/server/domain/word-lists tests/support/node/db.int.test.ts` (with the migration) | 108 files, 854 passed |
| `pnpm test` on the coupled chat, inference, serde, import and default-content suites (warning-notice, compose, core-rpg, turn-teaching, turn-wait-for-everyone, chat-duplicate-and-forks, chat-reasoning-and-move, banned-phrase-warning, stop-keeps, serde, import, default-content) | 78 files, 614 passed, 1 skipped |
| `pnpm test tests/support/node/db.int.test.ts` (without the migration) | 4 failed, as expected; this is main's migration |
| `pnpm test:tools tests/tooling/vite-compiler-cache-mode.int.test.ts` | 3 passed |
| `pnpm test:ct`, one file at a time, `CT_PORT=47911` | all green: tools-on-prefill 3, name-in-room 3, turn-drops 17, regex-not-applied 9, word-list-description 3, preset-words-section 7, word-list-context 6, word-list-member 14 |
| `pnpm lint:eslint:changed` | 46 files, exit 0 |
| Biome on the changed files | 0 |
| `pnpm depcruise` (whole tree) | 0; 11452 modules, no violations |

Owed to main:
- Generate the migration. The commit stays red on `db.int.test.ts` until then.
- The whole-tree barrier.
- The corpus does not need a republish for A1. The CTs boot the template through the chain, so it needs only the generated migration.

## Draft items

1. **The tools-on prefill door lands on the section's row.**
   - What: the Open Prompt door selects the tail-prefill section, not only the Prompt view.
   - Why: the room bus cannot carry a section key, and the client must not copy the depth rule. It needs a host-only read: the host's assembly preview names the section ids that reached after-history.
   - Done: the door selects the row, proven by the tools-on CT.
2. **A tail prefill from lore, a persona or a card's note offers no door.**
   - What: decide whether those homes get a door (the lorebook entry, the persona, the card), and add a `PREFILL_HOMES` member for each.
   - Why: today the host's notice for those homes offers nothing.
   - Done: each home's door is proven by a CT, or a ruling says none.
3. **`rewrite-keep-correction.ct.tsx` re-declares `THIS_CHAT_PROCEDURES`.**
   - What: import the exported list from `regex-stop-room.fixtures.ts`.
   - Why: the rule is one home per concept.
   - Done: one declaration remains.

# Review leg: `reports/code-reviewer/2026-12-11-mf10-review.md`

- Merged main at `112c5e2e5c` (merge commit `b5e473c668`).
- Fix commit: `83b87a1a17`, 15 files, `Refs 5284`.
- The throwaway `0066` migration and its journal entry were in place for the CT runs only, then deleted. `git status` was clean after the commit.

## Survey (review leg)

- ast-grep over packages and tests (10143 tracked ts/tsx files), ts and tsx each:

  | Pattern | ts | tsx |
  | - | - | - |
  | `storedDescription($$$)` | 4 hits (`write.ts`, `bulk.ts`, `portability.ts`) | 0 |
  | `insertRow($$$)` in word-lists | 3 (the same three files) | 0 |
  | `describedBy($$$)` | 1 (`bulk.ts`) | 0 |
  | `<field.TextareaField $$$ />` | 0 | 13 hits in 10 files; only the word-list editor passes `maxLength`, so the others render as before |
  | `relayLiveRoom($$$)` | 0 | 6 hits in 2 files |
  | `routeOrbSocket($$$)` | 4 fixture files | 105 hits in 61 files |
  | `$X.description` in word-lists client | 0 | 6 hits in 3 files |

- CodeGraph on this leg: not run. The previous leg's explore, callers and impact queries cover the same symbols.

## P2-1: description cap (blocking)

**Fix.**
- `WORD_LIST_DESCRIPTION_MAX` is exported.
- The bound `TextareaField` (`packages/client/src/forms/editor/bound-fields/textarea-field.tsx`) takes an optional contract cap:
  - native `maxLength`, so typing and a paste stop at the cap;
  - the `CappedFieldCounter` and the `CAPPED_FIELD_MAX_ROWS` ceiling;
  - text past the cap (it can only arrive by script, such as an older build's saved draft) is stated as the field's error.
- I made the over-cap state an error message and not a form validator. An invalid autosave form saves nothing (`create-autosave-entity-form.tsx:235,330`), so a validator would hold back the effect, which is the defect itself.
- The word-list editor's save sends `effect` always, and the description only when it is within the cap. The refusal copy has one home, `cappedFieldOverMessage` in `forms/capped-field-model.ts`, which the preset template footer now shares.

**Tests.** Two new cases in `tests/client/features/word-lists/surfaces/word-list-description.ct.tsx`:
- `:88`: a 2001-character fill leaves exactly 2000 in the box, and an effect change saves both the effect and the 2000-character description.
- `:105`: a 2001-character value set by script marks the field `aria-invalid`, the effect save lands, and the stored description stays the old one.

**Red first.** On the unfixed editor:
- `:88` failed at `:97`: the box held 2001 characters.
- `:105` failed at `:122`: no `aria-invalid`.

**Plants after the fix**, all red:
- The save sends an over-cap description: `:105` failed at `:129` (the effect poll).
- The textarea has no cap: `:88` failed at `:97` and `:105` failed at `:125`.
- The field states no over-cap error: `:105` failed at `:125`.

**Green.** The file passed 5 of 5 cases.

## P3-1: only a `json` import carries the description

- `bulk.ts:92` now reads the description only when `format === "json"`.
- New case: the exported file imported as `text` lands its lines as entries (the control) and a `null` description.
- Red on the old source: `description.int.test.ts:74`, `expected 'Phrases my narrator leans on.' to be null`.

## P3-2: NUL is stripped before the blank check

- `storedDescription` strips NUL (`withoutNul` from `@orb/kit/strings`) and then judges blankness. It has overloads now, so `string | null` stays `string | null`.
- New assertions: `" \u0000 "` on update and `"\u0000"` on create both store `null`.
- Red on the old source: `:36`, `expected '  ' to be null`.
- `pnpm test:mutation` on `description.ts` and `bulk.ts:92`: Killed 7, Survived 0 (9 CompileError).
- Left in the same class: the list name. `wordListNameSchema` (`.trim().min(1)`) passes `"\u0000"`, which then stores `""`. It is outside this brief; draft item 4 below.

## P3-3: placeholder copy

`WORD_LIST_DESCRIPTION_PLACEHOLDER` is now in `packages/client/src/lib/word-lists-names.ts`.

## Flake: `name-in-room-notice.ct.tsx`

**Cause.**
- The failing run's trace (`reports/ct-results/...-name-and-where-to-remove-it-chromium/trace.zip`) shows two `stream.connect` requests 1 ms apart:
  - the first ended `net::ERR_ABORTED` after 65 ms (the subscription's remount);
  - the second was still pending at the failure;
  - the page showed "No messages yet", so the whole turn was missing, not only its notice.
- `routeOrbSocket` handed the aborted request's handler the same frame supplier, and the relay's supplier advances one shared cursor. Whichever handler woke first took the turn's frames. When the dead one won, it fulfilled into a request nobody reads.
- This was the stub's defect. F7 did not cause it; the old relay had the same shared cursor.

**Fix** (`tests/support/node/route-orb-socket.ts`):
- Each connection watches for its own request failing (`watchAbandoned`). It then aborts its supplier's signal, serves nothing, and answers its route with `route.abort("aborted")`, because an unanswered route held `unrouteAll({ behavior: "wait" })` open.
- The handler stops waiting on a supplier that never settles after abort (composer-tail-line's supplier).
- The live-room relay returns `[]` to an aborted connection without advancing its cursor.
- The options doc states the supplier contract.

**den-stream.ct.tsx.**
- On main, its `delivered` counter counted the dead connection's frame. Two "started" frames were fulfilled, one of them into the aborted request, so `servedProgress` was off by one and the case passed only because of that.
- It now polls until a served progress snapshot exists, then checks the invalidation count. It passed 3 of 3 on its own and again in the final pass.

**Proof.**
- Before the fix:
  - my 4 runs at 4 workers: 1 of 48 cases failed;
  - the reviewer's runs: 2 of 4;
  - pristine HEAD, earlier leg: 3 of 5 whole-file runs red.
- After the fix: `--repeat-each=4` at the default 4 workers, 5 runs, twice:
  - with the final stub, 60 of 60 cases passed. Run 1 exited 1 only because the working-tree guard caught my mid-run edit to `textarea-field.tsx`; all 12 cases passed.
  - with the earlier form of the stub, another 60 of 60 passed.

**Every socket-stub CT** (63 files: `rg -l "routeOrbSocket|relayLiveRoom" tests -g '*.ct.tsx'`):
- First pass with the first version of the fix: 3 failed.
  - All three passed on main's stub, 2 runs each.
  - den-stream: the dead-connection miscount above.
  - composer-tail-line, two cases: the unanswered route hung `unrouteAll`.
  - Both were fixed as described above.
- Second pass: 403 passed, 1 failed. `platform-turn-notice-placement.suite.ct.tsx:54` failed on `page.goto: net::ERR_INTERNET_DISCONNECTED` while mounting. It passed 3 of 3 on its own and in the first pass, so I read it as an environment blip, not this change.
- Not covered: a CT that reaches the stub only through a `.ts` fixture without naming `routeOrbSocket` in the CT file itself.

## Checks (review leg)

| Command | Result |
| - | - |
| `pnpm typecheck` client, contracts, server | 0 |
| `pnpm typecheck tsconfig.node.json` | 0 |
| `pnpm typecheck tsconfig.tests-dom.json` | 0 |
| `pnpm test tests/server/domain/word-lists tests/client/features/chat/lib/warning-notice.test.ts` | 45 passed |
| `pnpm test:mutation` on `description.ts` and `bulk.ts:92` | 7 killed, 0 survived |
| `pnpm test:ct` final pass: tools-on-prefill 3, composer-tail-line 3, den-stream 2, word-list-description 5, turn-drops 17 | all green |
| `pnpm test:ct` name-in-room, x4, 5 runs | 60 of 60 |
| `pnpm lint:eslint:changed` | exit 0 (52 files, with the throwaway migration in place) |
| Biome | 0 |
| `pnpm depcruise` | 0, after `textarea-field.tsx` took `#forms` in place of a two-level relative import (`package-parent-climb`) |

## Draft items (review leg)

4. **A word-list name of only NUL stores as empty.**
   - What: strip NUL before `wordListNameSchema` judges `min(1)`, or refuse NUL in the name.
   - Why: the same class as P3-2. The reviewer named it.
   - Done: a name of `"\u0000"` is refused, proven by a word-lists test.
5. **Two spellings of the over-cap refusal.**
   - What: `prose-settings-model.ts:81` words its own "characters over the limit: trim it to save" without the number. Move it to `cappedFieldOverMessage`.
   - Why: one home per concept.
   - Done: one spelling remains.
6. **The reviewer's suspicion S2: seeded lists keep a `NULL` description.**
   - What: main's owed migration can backfill the three shipped lists by `source` and name.
   - Why: an install seeded before this change shows no description on the shipped lists.
   - Done: main decides whether to backfill when it generates `0066`.
