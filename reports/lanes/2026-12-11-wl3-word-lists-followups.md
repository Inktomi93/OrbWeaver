# wl3 — Word lists follow-ups 5259, 5261, 5262

Branch `wt/agent-a6db13da80b1d43fc`, base `fee127d8eb`. Commits listed at the end.

## Owed to main

1. **Migration** (`word_lists.source`, nullable JSON text; the drizzle schema change is in `packages/db/src/schema/word-lists.ts`). Generate it on main; expected SQL:
   `ALTER TABLE word_lists ADD source text;`
   Until it lands, every CT whose root is built from migrations fails to insert a word list. Seen: `tests/client/features/config/surfaces/config-collection-retry.ct.tsx` (4 of 7 cases: "table word_lists has no column named source"). Fresh-database roots (`createServerHarness`, `freshDb`) build from the live schema and pass.
2. **Corpus republish** after the migration (the committed corpus is migration-built).
3. `pnpm e2e`, `pnpm unwired`, whole-tree depcruise: not run (brief).
4. A2 needs no migration: the cuts ride the `message_variants.metadata` sidecar.

## 5259 (A1) — shipped slop lists

- Vendored `packages/default-content/word-lists/antislop-sampler/` (LICENSE verbatim Apache-2.0, NOTICE, the two JSON sources at upstream commit 0ae330e98fbe6f09351f2d1063a51956378a44b2; values verified equal to upstream, whitespace Biome-formatted, NOTICE says so).
- `packages/default-content/src/word-lists.ts` rebuilds `lists.py`'s Paech-only `rp` build (weighted + ranked, unify: drop blank and weight outside (0,1), keep min weight per normal form, sort) and maps weight `w` onto the effect scale as `round(ln w)` — the antislop proxy applies `ln(w)` as a logit bias (`core.py`), and our effect is the logit-bias value. One effect per list (D358), so three lists: "Slop phrases: strong" (-3, 1197 entries), "medium" (-2, 1041), "mild" (-1, 652). No bans. The full build (51,042 entries) exceeds `WORD_LIST_ENTRIES_MAX` (10,000): refused with that evidence. No Sukino, no flashnext overlay.
- Seeding through the D263 manifest (`wordList` item kind) and the per-account ledger; a list already holding a shipped name is kept, never overwritten. **Seeded lists start unattached to any preset** (seed test asserts `usage.presets` is `[]`).
- `word_lists.source` (name, author, url, licence; set only by the seed, carried by export/import); the context pane's Source section shows "antislop-sampler by Sam Paech", "Licence: Apache-2.0" and a copyable URL.

Seed effect on suites, file by file: `tests/server/domain/word-lists/verbs/portability.int.test.ts` case 1 counted the library and was rewritten to count the shipped lists (fixed). The broad run's four ~5 s timeouts (restore-picked-sections, remove-with-scripts, backup-rejected-leaf ×2) pass alone; with the seed removed the same files pass, so I read them as load, not the seed (readSeedWordList ≈ 40 ms warm). `config-collection-retry.ct.tsx`: migration (above). Other word-list CTs (member, context, preset-words-section, turn-drops-notice, config-list-arrival) pass.

## 5261 (A2) — what the ban caught

- `ChatResult.wordCuts` (each cut: the entry's phrase and `ban`/`push`) → `TurnEconomics.wordCuts` (joined across tool legs) → `message_variants.metadata.wordCuts` (host plane).
- Members read counts only: `MessageView.wordCuts?: { ban, push }` through one projection `variantWordCutsOf` used by both the read seam and the commit seam; absent when nothing was cut. The bus carries the counts, never a phrase.
- Host reads phrases on `VariantWireView.wordCuts` (host-gated `getVariantWire`). A member→host fork drops them (`fork.ts`).
- Client: metadata row "1 banned phrase cut, 2 pushed-down phrases cut" (essential provenance, no toggle); wire viewer "Phrases cut (n)" section.

## 5262 (A3) — risky entries and names in the room

- `packages/client/src/lib/word-risk.ts`: one home for the common-word set (Oxford English Corpus top 100 lemmas, via Wikipedia "Most common words in English", source named in the header), risks `punctuation` / `common` / `short` (≤ 2 letters or digits), at a ban or a push-down at or below -10. Warned, never blocked, in the editor's rows, the list's context pane ("n phrases can wreck replies" section) and the preset's own phrases rows.
- Turn time (`plan/words.ts`), per the coordinator's ruling (option a, D358 unchanged): a ban entry equal to a name in the room stays skipped and now raises `sampling_knob_dropped` with the new cause `name-in-room`, one per source: `knob: "wordLists"` for an attached list (message names the list), `knob: "bannedStrings"` for the preset's own phrases. The bus carries knob and cause only, so the room's notice says where the ban lives (a word list vs the preset's own phrases) but cannot name the list; the list name is in the resolver message only. A slop list's name skip stays silent (its design).
- Judgment calls to confirm: the strong push-down threshold (-10), "short" = ≤ 2 letters/digits.

## Tests (production entry, layer, red)

| Test | Entry | Layer | Red proven by |
| - | - | - | - |
| `tests/server/domain/word-lists/verbs/seed.int.test.ts` (3) | `app.contentSeeder.ensureSeeded`, restarted harness | composed int | effect floor, conflict overwrite, source dropped, list removed from manifest |
| `portability.int.test.ts` (rewritten case) | `wordLists` export/import verbs | composed int | serde drops source, import drops source |
| `word-list-context.ct.tsx` source case | context pane over a seeded owner | CT | source section hidden |
| `tests/server/domain/chat/engine/variant-word-cuts.int.test.ts` (2) | `chat.send` on a native-ban own server, member seated | composed int | engine drops cuts, read seam drops counts, phrases leak into the view, reason flipped, wire drops phrases, counts on an uncut reply |
| `tests/client/features/chat/components/message-word-cuts.ct.tsx` (2) | real turns, transcript + wire viewer | CT | row datum hidden, wire section removed |
| `banned-phrase-warning.int.test.ts` name case | `chat.send`, bus replay | composed int | drops not emitted, list source keyed as extras |
| `native-phrase-ban.int.test.ts` (+1 case, +1 assertion) | runtime root `runChatTurn` | composed int | slop skip made loud, drops not emitted |
| member / context / preset-words-section CT risk cases | the real editor, pane, deck | CT | `wordRiskOf` always null, every negative effect risky |

The reference JSON `tests/server/domain/word-lists/verbs/antislop-rp-reference.json` was built by running upstream `lists.py` (`python3 -I wl3-reference.py /home/inktomi/inktomi-stack/llm/samplers <out>`), so the seed test compares against the upstream builder, not a copy of ours.

## Floor

- `pnpm typecheck` contracts, db, default-content, inference, server, client, node, tests-dom, world-browser: exit 0.
- `pnpm test tests/contracts tests/inference tests/server/domain/chat tests/server/domain/word-lists tests/server/domain/preset tests/server/primitives/serde tests/server/entry tests/client/lib tests/client/features/chat/lib tests/client/features/credentials tests/client/data tests/db`: 911 files passed, 6523 tests passed, 2 failed — both in `tests/db/migrations/schema-snapshot.int.test.ts`, which name exactly the owed statement ``ALTER TABLE `word_lists` ADD `source` text;``. They go green when main generates the migration.
- `pnpm lint:eslint:changed`: exit 0, 55 files changed against main.
- Commit: `47074fa977` (55 files, one commit; Closes 5259, 5261, 5262).
- CTs one at a time on CT_PORT 3741: message-word-cuts 2/2, word-list-context 5/5, word-list-member 13/13, preset-words-section 6/6, word-list-adjacent sweep (above).
- `pnpm lint:eslint` on all 53 changed TS files: 0 problems (2 reply-plan ownership errors fixed). Biome on every changed file: clean.
- `pnpm knip`, `pnpm knip:prod`: exit 0 (three unused exports removed).

## Survey

- CodeGraph: explore `SEED_MANIFEST`/seed walker, `VariantMetadata`, `ChatResult`/`ttftMs`, `variantWire`, `buildWordList`/`parseWordList`; impact `WordListView` (34 symbols); callers `SeedManifestItem` (7).
- ast-grep `$X.wordCuts` / `$X?.wordCuts`, `-l ts` (4315 files scanned) and `-l tsx` (1129): reads in pipeline, provider-bridge, queries, messages, engine, metadata row — every one is this change.

## Review leg (2f36c9dbda, Refs 5259)

- F1, which case: there are two separate doors. `importFile` (`packages/server/src/domain/word-lists/verbs/portability.ts:44`) has one caller, the backup bundle registry (`packages/server/src/entry/compose/portability.ts:180`), and it keeps `source`. The single-list import is `importWords` (`packages/server/src/domain/word-lists/verbs/bulk.ts:107-117`). It reads phrases through its format readers and never read `source`; it now writes `source: null` explicitly, with the reason on that line. The contract comment (`packages/contracts/src/word-lists/index.ts:80-82`) now states both doors. A hand-edited bundle can still set `source` on restore, which your ruling accepts for the owner's own data.
- Tests:
  - `portability.int.test.ts` "a shared file of a shipped list imports…": goes red when `bulk.ts` takes the file's source.
  - `variant-word-cuts.int.test.ts` fork case: goes red when `fork.ts:128` copies `parsed.wordCuts`.
  - `tests/client/lib/word-risk.test.ts`: goes red when the threshold uses `<` or is off by +1.
- F8: the orphaned doc comment was moved to `cutRoom`.
- Note: a member's fork loses the cut counts as well as the phrases, because the counts are derived from the stripped phrases.

## Merge leg (c29ddddb62)

- Merged main 2793293fc2 into my tip: no conflicts, no migration.
- The word-list-member CT passed 13/13 on four separate runs on CT_PORT 3741. The useMemoCache 5-vs-6 failure did not reproduce.
- Where the error would come from: `packages/client/src/features/config/lib/config-selection-title.ts:63` swaps each collection's `useMemberTitle` inside one fiber. In the merged CT build, all four of those hooks compile to `useMemoCache(6)`, so these commits cannot produce a 5-vs-6 mismatch.
- Suspected cause: main's checkout differs from its commits. The onboarding snapshot listed uncommitted changes there, including `package.json`.
- Latent risk, not fixed: no check holds the four hooks to the same compiled cache size. Opting them out with "use no memo", or changing the contract to hand over query options, would remove the risk; that is main's design call.
- Other CTs on the merged tree:
  - message-word-cuts 2/2, preset-words-section 6/6, word-list-context 5/5;
  - config-collection-retry 4/7 failed, because the `word_lists.source` migration is not generated here.

## Draft items

1. Title: The room's name-in-room notice cannot name the word list. What: the bus carries knob and cause only (D359), so a member's notice says "a word list" and the host gets no list name either. Why: the host must hunt for which list holds the name. Done when: the host's own notice names the list (a host-only channel) or the owner rules the generic copy final.
2. Title: config-collection-retry and every migration-built CT fail until the `word_lists.source` migration and the corpus republish land. Done when: main generates the migration, republishes, and the CT passes.
