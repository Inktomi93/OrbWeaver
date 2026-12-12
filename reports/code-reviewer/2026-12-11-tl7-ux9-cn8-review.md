# Review: tl7, ux9, cn8 (2026-12-11)

Branches reviewed with `git diff main...<branch>`:

- tl7 `wt/agent-a4f65692d56cf9f07` @ e20077437c (Closes 5280, 5277)
- ux9 `wt/agent-a596e8cc89e4c547b` @ aaf0e90f71 (66abd10224 + aaf0e90f71 + a merge of main)
- cn8 `wt/agent-ab0b669cc48da64a5` @ 63e8a452d9 (Closes 5279, 5278, 5268)

Verdict: **blocking for cn8 only** (one P2: a new dependency-cruiser error that turns the pre-push gate red). tl7 and ux9
can merge. The three branches merge textually clean in any order tried (tl7 → cn8 → ux9 via `git merge-tree`), and the
combined tree passes every suite listed below.

## Method

- A detached review worktree at a simulated merge train: `/home/inktomi/inktomi-stack/development/orbweaver-review-train`
  (commit ce4d06b368 = main + tl7 + cn8 + ux9, built with `git merge-tree` / `commit-tree`; no ref moved). Mutations
  were planted there only and reverted with `git show HEAD:<path> >`.
- Lane worktrees were used read-only for per-lane runs (tests, lint, depcruise).

## Commands and results

| Where | Command | Result |
| - | - | - |
| tl7 worktree | `pnpm test:tools` vite-compiler-cache-mode, eslint-closed-union-dispatch, eslint-inference-http, eslint-raw-intrinsic-paint, eslint-viewer-visibility-parameter, native-token-scales, eslint-feature-classname | 7 files, 365 tests passed |
| tl7 worktree | `pnpm lint:eslint packages/inference/src packages/contracts/src/inference packages/client/vite.config.ts` | exit 0 |
| tl7 worktree | `pnpm test` native-phrase-ban, reasoning, tool-call-reshaped-nulls, reply-reshape, turn-teaching.suite | 5 files, 76 passed |
| each lane worktree | `pnpm depcruise` (whole tree) | ux9 6 errors, tl7 11, cn8 12 (breakdown under F1) |
| main | `pnpm test tests/client/owner-css-surface.repo.int.test.ts` | **1 failed** ("the committed manifest is the one the live sources render"): main is already red here |
| train | `pnpm test` turn-teaching.suite, banned-phrase-warning, seed-card-text, word-lists seed, word-risk.dom, owner-css-surface.repo, reasoning, native-phrase-ban, tool-call-reshaped-nulls | 9 files, 96 passed |
| train, mutated | `pnpm test tests/server/domain/embeddings tests/server/domain/chat/verbs/turn-teaching.suite.int.test.ts` with two plants (below) | 1 failed / 163 passed: the pipeline plant was caught, the store plant survived |
| train | `CT_PORT=47817 pnpm test:ct` (see CT section) | see CT section |

Mutations (train worktree, each reverted):

1. `packages/server/src/domain/chat/engine/pipeline.ts:776` `if (args.kind === "continue")` → `if (false)`: killed by
   `turn-teaching.suite.int.test.ts` "a folded Continue that carries tools stands its row down and raises the Continue's
   notice" (failure at :541).
2. `packages/server/src/domain/embeddings/verbs/store.ts:90` version gate → `return encoding === encoding ? seeded : null;`
   (serves every card-text seed regardless of `textEncodingVersion`): **survived** all 35 embeddings files including the
   new `seed-card-text.int.test.ts`. See F3.

## Claim verdicts

### tl7

**C1 — CONFIRMED.** `reactCompilerOptions(command)` (`packages/client/vite.config.ts` tl7 :360-363) sets
`environment.enableResetCacheOnSourceFileChanges: command === "serve"`, and `reactCompilerTransform` passes the same object
to the preset and to `withCompilerTransformCache`, whose toolchain digest hashes `JSON.stringify(presetOptions)` (:386).
- Dev HMR keeps the guard: in `babel-plugin-react-compiler@1.0.0/dist/index.js:108432-108440` the env predicate is
  consulted only when the option is not `false`; an explicit `true` keeps the guard regardless of NODE_ENV. The test's
  positive control (`cold.dev` matches the `$[0] !== "<sha256>"` guard, `cold.prod` does not) passed.
- Other inputs: `reactCompilerPreset` passes options straight through (`@vitejs/plugin-react` dist :45-52);
  `@rolldown/plugin-babel` loads with `babelrc: false, configFile: false` (dist :347-350), so BABEL_ENV/NODE_ENV `envName`
  has no config `env` block to select; every other `process.env` read in the compiler bundle is a bundled library
  (invariant, react-is, debug) that does not shape output. Remaining unhashed input: `@babel/core` (F5, pre-existing).
- The new test drives the real config's composed plugin instance in one child process per mode and would have failed on
  the old config (lane's red at `expect(warm).toEqual(cold)`; I agree from the code: the old key was mode-free).

**C2 — CONFIRMED.**
- Five suites route real paths through `scopePath`/`trackedFile` (counts 6/3/3/4/3); three joined `repo-integrity`
  (`lefthook.yml` :109-111). `eslint-policy-configuration` stays out at 26 s, with a drafted board item; acceptable
  against 5277's "each fast suite".
- Rule shapes: closed-union exits now include continue/break and joined runs; scrub rule follows templates, binary,
  logical and conditional values; reply-read rule unwraps `AssignmentPattern`. All three suites green; inference lint
  exit 0.
- Rewrites behave the same:
  - `phrase-ban.ts runBanned`: verdict kinds are exactly `stepped | ends | cut` (`verdictOf`, :492-499). `continue`
    inside the switch continues the `for`, `break attempts` exits the loop, the `cut` arm is the old fall-through body
    verbatim. Equivalent.
  - `plan/reply.ts dropAt`: `Segment` is exactly `name | items | values` (:16). `items` still runs before the
    plain-object check; `values` and `name` keep `isPlainObject` guards; `dropNamed` is the old tail verbatim.
    Equivalent.
  - `plan/reasoning.ts wordTrait`: `EFFORT_OFF` is `"none"` (`contract/compose.ts:39`). Old order checked `none` before
    `undefined`; new order checks `undefined` first, but the two are disjoint, so the result is identical for every
    input. Equivalent.
  - native-phrase-ban, reasoning, tool-call-reshaped-nulls and reply-reshape suites pass.
- Turn-teaching Continue-absence assertions restored at :503 and :557 (tl7) and still pass on the train together with
  cn8's new Continue case.

### ux9

**C3 — CONFIRMED.** `openableSourceHref` (`packages/client/src/features/word-lists/lib/word-source-href.ts`) probed with
23 inputs in node (script `/tmp/claude-1000/s/543703579903/scratchpad/rv-href.mjs`):
- Refused (`null`): `JAVASCRIPT:alert(1)`, leading spaces/NUL/tab inside `javascript:`, `//evil.test/x`
  (scheme-relative has no base, so `URL.parse` returns null), `data:`, `blob:`, `file:`,
  `https://bank.test@evil.test`.
- Accepted and normalized: `HTTPS://Example.COM/a` → `https://example.com/a`; fullwidth host → `example.com`; Cyrillic
  host → punycode; `https:\\evil.test` and `https:evil.test` → `https://evil.test/`.
- `window.open(href, "_blank", "noreferrer")` opens the parsed href, and `noreferrer` implies `noopener`.
- No scheme or credential bypass found. Display-versus-open drift exists (see Suspicions); it is not a bypass.

**C4 — CONFIRMED.** The keys stay `wordList:antislop-sampler-{strong,medium,mild}` (`packages/default-content/src/manifest.ts:37,64-66`).
The seeder skips a recorded key (`packages/server/src/domain/settings/seeder/content.ts:42`), and `user_seed_ledger`
(`packages/db/src/schema/settings.ts:56-68`) is keyed on `(user_id, item_key)`. An existing install keeps its old-named
lists and gets no new copy. A fresh install gets the new names. No other code keys on the old names
(rg over the tree, json included: 0 hits for `Slop phrases`).

**C5 — CONFIRMED (typecheck only; the render seam is unproven by any test, F6).**
- Data flow: `about?` sits on the `body` arm (`collection-contracts.ts:187`); `memberArm` maps it to `(() => ReactNode) | null`
  (`config-context.tsx:168-171`); `TeacherAbout` renders `state.member?.about?.()` (`config-teacher.tsx:152`).
- `memberArm` is the only producer of `ConfigContextState.member`, so the required field cannot be left out elsewhere.
- The tab sits under `section-context-host.tsx`'s `QueryBoundary`, so the suspending `WordListAboutBody` is held like
  the Applies body.

**C6 — CONFIRMED.** Code: the semantic and fallback answers both return `<ResultsView>` at the root of
`UnifiedResultsRead`. Its slots hold fixed positions (a `null` keeps a slot). The `text` and `characters` arms of
`ResultBranch` both render keyed `<Stack key={characterId}><CharacterHitRow/>` rows, so React keeps the list and its rows
across the flip. The lane's CT proves the list node survives. My focus probe tests the focused element itself.

**C7 — CONFIRMED.**
- `git diff main...ux9 -- packages/client/owner-css-surface.ts` holds 16 added rows and 0 removed.
- Each added slot exists in source (rg: one file each for all 16).
- Main's `owner-css-surface.repo.int.test.ts` fails today ("the committed manifest is the one the live sources render"),
  and passes on the train. The extra rows are correct regeneration.

**C8 — CONFIRMED (honours the policy's intent).**
- `@orb/client/lib` is the client lib door, and the three CTs and the dom test now pass `tests-client-front-doors-only`
  (those four errors are gone from ux9's depcruise and present on tl7/cn8, which branch from a main that still has them).
- `seed.int.test.ts` reading `antislop-rp-reference.json` with `readFile`: `node-tests-closed-test-side-imports` closes
  the Node world's *module graph*. The policy's remedy ("List a new file there with its reason, or reach it through a
  testkit door", `.dependency-cruiser.ts:2058`) targets importable code. A reference data file is now read as data, so it
  adds no module edge, typecheck input or browser/Node coupling. The suite already parses it through zod
  (`referenceSchema`), so dropping the typed import loses no check.
- Precedent: ten Node suites already `readFile` JSON fixtures (e.g. `tests/server/transport/trpc/bounded-list-inputs.int.test.ts`).
- Not a dodge.

### cn8

**C9 — CONFIRMED.**
- On the bus: `wordListId` is typed `typeIdSchema(ID_PREFIX.wordList)` on the warning (`contracts/src/inference/warnings.ts`).
  It is mapped through `settingsAdjustedOf`. The list name stays only in the resolver's `message`, which
  `settingsAdjustedOf` does not copy.
- Test: `banned-phrase-warning.int.test.ts` asserts the serialized events contain neither the list name nor the phrase
  (`CHARACTER.toLowerCase()`).
- Client: `createWarningSurface.raise` reads the library only when `viewerIsHost(chatId)` and a warning carries an id.
  A member gets `{ host: false, wordLists: empty }`, so no list name. `nameInRoomNotice` drops the "remove it from …"
  sentence when `!host`.
- Production callers of `warningNotice`/`turnDropsNotice`/`settingsAdjustedNotice`: only `turn-warning-surface.ts:157,162`,
  and both pass a reader. rg over `packages/client/src` and `packages/ui/src` finds no other call.
- Member delivery: `stripChatEventForMember` (`member-visibility.ts:216-235`) passes `settings_adjusted` through
  unchanged, so a member's socket does receive `wordListId`. It is an opaque id; see Suspicions for the regex-precedent
  question.

**C10 — CONFIRMED.** `prefillFitFor` returns a warning only when tools are offered and the route does not honor
`prefillWithTools` (`plan/compose.ts:843-849`). Every combination (`pipeline.ts:765-781`):

| Turn | Model accepts prefill | Route with tools | Authored depth-0 | Old | New |
| - | - | - | - | - | - |
| any | no | — | — | none | none |
| any | yes | tools absent, or honored | any | none | none |
| send | yes | refused | no | none | none |
| send | yes | refused | yes | tail code | tail code |
| continue | yes | refused | no | **none** | `prefill_suppressed_by_tools` |
| continue | yes | refused | yes | **tail code** | `prefill_suppressed_by_tools` |

The two changed rows are the fix.
- Tests: the new server case is killed by mutation 1. The Continue-with-authored-tail row is covered only by the CT
  (`tools-on-prefill-notices.ct.tsx`), which does not assert the tail code is absent on the Continue turn.
- Honored routes keep the existing "says nothing" case plus tl7's restored absence assertions.

**C11 — CONFIRMED in code; the mismatch arm is untested (F3).**
- `seedFor` (`store.ts:72-91`) serves an image seed on dims match.
- It serves a card-text seed only when `seeded.textEncodingVersion === (encoding?.version ?? null)`.
- Packaged rows: 10 `card-text` at version 1, 11 `image-raw` at `null` (read from `embeddings.json`).
- `localTextEncoding.version` is `z.literal(1)` and cannot be overridden (`override.ts:129` omits it).
- Seeds reach only local connections (`seed-embedding.ts:8` gates on `execution.seedVectors`, true only for local,
  `operation-capabilities.ts:22`).
- An encoder with no text encoding requires `null`, which no card-text row carries, so it always embeds live. That is the
  safe direction, and it changes nothing today: the only local text encoder is local-light, which declares the encoding.
- A row missing the field reads `undefined` and matches neither `1` nor `null`, so it is refused.

**C12 — REFUTED (one sentence).**
- `tailPrefillNotice` (`packages/client/src/lib/adjustment-notice.ts`, cn8 :294-301) tells the host "To keep it, turn
  this chat's tools off, **or remove the response prefill**." Removing the prefill does not keep it.
- This is the same self-contradiction F11 was raised for ("to keep the ban, reword the phrase"), reintroduced in F4.
  UX's suggested copy said "move the prefill off depth 0".
- The rest holds: F4 names the response prefill, claims no tool ran, names no Continue and branches host/member. F11
  names the list, drops the contradiction and branches the advice.
- Route the wording to ux-reviewer (F4 below).

## Findings

**F1 — P2, blocking cn8. New dependency-cruiser error.**
- Where: `tests/server/domain/embeddings/verbs/seed-card-text.int.test.ts:9` imports `buildCardEmbedText,
  DEFAULT_CHARACTER_CARDS` from `@orb/server/domain/character`.
- Rule: `tests-server-mirror-own-module` ("A suite under tests/server/<tier>/<name>/ runs only its own module and the
  primitives; other production reaches it through the composed root", `.dependency-cruiser.ts:1358`).
- Failure: after merge, `pnpm depcruise` on main gains this error, and pre-push runs dependency-cruiser.
- Breakdown: cn8 has 12 errors = 6 agent-sdk (main's) + 5 word-risk/seed-json (main's, fixed by ux9) + this new one.
  The lane report says it did not run depcruise because "no import edges changed"; this edge is new.
- Fix direction: read the shipped card texts through the composed root (the seeded characters' own rows), or move the
  case to the tier the rule allows.

**F2 — P3, file. A tools-on Continue with an authored tail has no server-suite pin.**
- The Continue + authored depth-0 + refused-route row of the C10 table (the 5267 defect's sibling, which raised the
  wrong code before this fix) is proven only in `tools-on-prefill-notices.ct.tsx`.
- That CT asserts the Continue toast is visible. It does not assert `tail_prefill_suppressed_by_tools` is absent for the
  Continue turn.
- Failure: a regression that raises both codes on that turn stays green.

**F3 — P3, file. The text-encoding version gate has no failing test.**
- Mutation 2 (`store.ts:90` → serve every card-text seed) survived all embeddings suites.
- The lane names the gap: every packaged row is version 1, and the version is a literal 1.
- Effect: none today. When the windowing recipe moves to 2, nothing proves old-geometry vectors are refused.
- Done when: a composed-root case serves a card-text seed whose `textEncodingVersion` differs from the encoder's (or is
  `null`) and the card reaches the model.

**F4 — P3, copy (ux-reviewer). The F4 notice contradicts itself.** See C12: `adjustment-notice.ts` cn8 :296
`To keep it, turn this chat's tools off, or remove the ${RESPONSE_PREFILL_NAME}.`

**F5 — P3, file, pre-existing (code confirmed, effect unproven). `@babel/core` is outside the compiler cache key.**
- `COMPILER_TOOLCHAIN_PACKAGES` (`vite.config.ts` :379) hashes the compiler, plugin-react and plugin-babel entry files.
- `@rolldown/plugin-babel` imports `@babel/core` as a peer (`package.json` peer `^7.29.0 || ^8.0.0-rc.1`, `dist/index.mjs:3`).
- A `@babel/core` bump changes parse and generate behaviour while serving the old entries. This bears on C1's wording
  ("no other compiler input outside the key"), not on its compile-mode fix.

**F6 — P3, file. The About-tab seam renders in no test.**
- rg over `tests/client` for `teacher-about`, `TeacherAbout`, `word-list-about-body` and `member?.about` finds 0 hits
  (positive control: `word-list-used-by` hits `word-list-context.ct.tsx:55`).
- `WordListAboutStory` mounts `WordListAboutBody` directly. Deleting `{state.member?.about?.()}` at
  `config-teacher.tsx:152` would leave every test green while F10's fix vanishes from the shell. The lane names this gap.

**F7 — P3, file. The member case of `name-in-room-notice.ct.tsx` bypasses the member's stream door.**
- `relayLiveRoom` (`tests/client/features/chat/components/live-room.fixtures.ts`) feeds every root bus event for the chat
  straight to the page. The production door, `chatRoomSource.run` → `resolveLiveYield` → `stripChatEventForMember`,
  projects events per member.
- Today the projection passes `settings_adjusted` through unchanged, so the result matches.
- Failure: a change that withholds or strips this warning for members (as the regex warnings already are,
  `member-visibility.ts:228`) leaves the member CT green while production members see nothing. This bends Spine-Testing
  §9 "Mount the real door".

**F8 — P3, process. ux9's report states its survey was not run per item.** Its survey line reads "codegraph_explore was
not run per item … ast-grep not run". The lane skill makes a report without the survey "treated as unverified". The
findings above were re-derived independently.

## Suspicions (not findings)

- **Display versus open.** The source row shows the raw `source.url` but opens the normalized href:
  - `https://bank.test\n.evil.test` displays with a space and opens `https://bank.test.evil.test/`.
  - A Cyrillic host displays as Latin-looking text and opens punycode.
  - This is self-inflicted through a restored backup, with no scheme escape. Showing `href` as the link text would close
    it.
- **`wordListId` reaches members.** The regex warnings are withheld from members because they name a host-owned row
  (`member-visibility.ts:225-229`). `wordListId` is the same class of host-owned row identity, passed through. The id
  names nothing a member can resolve, and the warning already says a list exists, so I see no leak. It is an
  inconsistency the owner may want ruled.
- **`HOST_READER` is the default.** `warningNotice` and `settingsAdjustedNotice` default their `reader` to the host. Every
  production caller passes one today. A future member-facing caller that forgets it fails open into host advice. A
  required parameter would close that by type.
- **`WORD_TURNS_OFF` restates the off word.** It hard-codes `none: true` beside `EFFORT_OFF = "none"`, a second home for
  "which word is off". A computed key `[EFFORT_OFF]: true` would keep one home.
- **tl7 case 2 cannot fail with the fix removed.** "the four member-title hooks … compile to one memo size in each mode"
  passes on the old config with a clean cache (lane says so). It pins the four hooks' source shape, not the cache key.
  It is a guard for the draft item, not proof of 5280.

## CT section

`CT_PORT=47817 pnpm test:ct` on the train, nine files: corpus-search-fallback, word-list-context, word-list-member,
preset-words-section, message-word-cuts, name-in-room-notice, tools-on-prefill-notices, turn-drops-notice, plus my
scratch focus probe. Result: **55 passed (1.7 m)**, exit 0.

Focus probe for C6 (scratch file, deleted after the run): a copy of the encoder-outage case.
- Before the flip it focuses the first result row's button and tags that DOM node with an expando.
- After the flip to semantic it reads `document.activeElement`.
- Output: `RV-FOCUS {"before":"<button … aria-label=\"Ledger keeper\" …","after":{"tag":"BUTTON","same":true,…}}`.
- The same element node keeps focus across the flip. Its `aria-describedby` gained the semantic subtitle, which shows
  the row re-rendered in place rather than remounting.

Review worktree left at `/home/inktomi/inktomi-stack/development/orbweaver-review-train` (detached, clean); remove with
`git worktree remove` when done.
