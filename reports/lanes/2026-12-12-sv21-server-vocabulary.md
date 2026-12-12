# sv21: packages/server and showcase-plugins to zero on closed-vocabulary and no-inline-union-alias (5308, 5309)

## Final leg (combined branch, tip 9f0fbdf047)

- Merged main `4c134a5225` (`476a0ce57a`; conflicts in `local-light-copy.ts` and `model-cache.ts` resolved keeping both intents) and sw20 `cdb6c26564` (`b69abda896`, clean).
- Review fold-ins in `9f0fbdf047`: F1 (snap reads `RETIRED_SECTION_HEAL` from the syntax tree, throws when absent; `parse.test.ts` 12/12 with `/analytics` beside `/worldInfo`), F4 (`as const satisfies` on the moved tables, `KEYED_ARRAYS` states its satisfies), F5 (maintenance kinds exclude `import-bundle` and `buddy-build` by name). Also fixed: side-gen and reactions tests, and `LITEROUTER_VARIANT_WINDOWS` back to plain `satisfies` (the `as const` narrowed `served` into a closed 7-member union that `orb/closed-union-dispatch` refused).
- Checks on the final tree: `pnpm lint:eslint:parts` all 9 parts exit 0; typecheck of kit, contracts, inference, server, client, ui, tooling, `tsconfig.node.json`, `tsconfig.tests-dom.json` exit 0 (inference rerun after the literouter edit); `pnpm biome:check` 0; `pnpm depcruise` 0 violations (11511 modules); `pnpm knip` 0; `pnpm knip:prod` 0; `pnpm test tests/server tests/inference tests/contracts tests/kit --maxWorkers=4`: 1600 files passed, 15 skipped, 10864 tests passed, 0 failed; `pnpm test:tools` on 6 files (closed-vocabulary, closed-vocabulary-typed, inline-union-alias, vocabulary-literal, eslint-error-name, snap parse): 365 of 365.
- Not obtained: a red proof for the data-layout `constructor` cases (the permission classifier denied a temporary production cast; `pnpm test:mutation` showed killed 0).

## Setup

- The first merge of ra17 (`7d17bcbef7`) into a main-based tree conflicted in 6 inference files (ra17 branched before main's ScrubbedText change). I aborted at the coordinator's ruling and merged ra17's own merge of main instead: `0f02215149` (fast-forward), then `05ea537995` (fast-forward), then main `78ba9b765f` (clean merge `44c57db416`). My six hand resolutions matched ra17's.
- Survey: whole-tree rule runs stand in for structural scans (the rules are the search), `eslint --format=json` over `packages/server/src packages/showcase-plugins/src` (2051 files). Per site I read the declaration and its readers with `rg` over `packages tests`. The codegraph index was built (`scripts/worktree-codegraph-index.sh`); no MCP query was needed because every finding names its site and the readers were few.

## Counts

| Point | closed-vocabulary | no-inline-union-alias | total |
| - | - | - | - |
| Before (ra17 `05ea537995` plus main) | 22 | 11 | 33 |
| After | 0 | 0 | 0 (2051 files; showcase package 13 files, 0) |

The `GET`/`POST` sites ra17 left for me are not findings on this tree: `egress.ts` is the only production module that spells the pair (the plugin ABI and the provider fetch have their named types), and `bundles/card-atlas/main.ts` lints at 0. I left both alone. Touching card-atlas `main.ts` would also stale `release-entries.json`.

## Fixes by kind

- String tables kept under `satisfies` and read by own key: `IMAGE_NAMES` (assets mime, keyed by `SNIFFED_IMAGE_MIMES`), `FIELD_BOOSTS` (keyed by `INDEX_FIELDS`), `LEGACY_ENTRIES`, `LOG_LEVEL_VALUES`, the rpg `KEYED_ARRAYS` (reads go through `keyedPlaneOf`).
- Zip entry records read by own key: plugin manifest (3 reads), docx, epub.
- Partial tables: `ROUTE_WITHHELD_CODE` is total over `RouteWithheldWarningCode`; `NON_PORTABLE_CANON` is a list of rows that each name their table (`NonPortableCanonRow`), because nothing in production reads it by key and only the portability suite reads it; `CARD_DATA_HEAL` became `HEALED_FIELDS` (total over `FieldHeal`) plus `healOf`; the legacy card tables are total over `LEGACY_READ_FIELDS`, the carried planes read their own name.
- Loose reads: `serde/card` `notes["en"]` by own key; env record `input[key]` by own key; bug-report slices are one literal (no `Record<string, ...>` plus later assignment); blob headers are one literal with a conditional spread.
- ST month table: deleted, derived from `ST_MONTHS` (name lowercased, number is index + 1).
- A3 merges by concept: `AuthFallback` / `AUTH_FALLBACKS` in `@orb/contracts/identity` (env contract x2, env record x4, disclaimer, auth contract; the `z.enum` reads the tuple); `BuddyBranchStart` in the buddy contract (3 sites: contract, persistence, history); `AuthorsNoteEdge` from `@orb/kit/world-info` for the injection seat (the same type `ChatInjection.noteEdge` carries).

## Behavior changes

1. `DATA_LAYOUT_SKIP=constructor` (also `toString`, `__proto__`): the old read took the inherited `Object` member as a legacy entry and failed with the nonsense message "which it cannot keep: set undefined to keep ...". It now fails as "not a legacy entry". Test: `tests/server/foundation/data-layout/index.test.ts` (3 cases, green after). Red proof: not obtained. My hand revert of the read to the old index was denied by the permission classifier, so I did not work around it; `pnpm test:mutation` on the file produced no mutant that restores the old read (the new cases show "covered 42, killed 0"). The old behavior follows from the old source: `LEGACY_ENTRIES["constructor"]` is `Object`, `Object.keptBy` is undefined, `undefined !== null`.
2. `levelValue("constructor")` returned a function typed as a number. No observable change through `/api/_debug/logs?level=`: a function compares as NaN, so no line was dropped either way. No red test is possible through a door; the module is not exported.
3. rpg `KEYED_ARRAYS["constructor"]` (path segment) would have crashed `mergeKeyedArray` (the inherited `Object` was taken as a plane with no `keyOf`). No product path reaches it: the patch schemas strip unknown keys, and `merge.ts` is not exported through the rpg door, so a test cannot name it. Fixed by the own-key read; no test.
4. Unflagged reads of the same class left: epub `files[opfPath]` and `files[path]` (an inherited name as a spine path; the loader throws on it instead of skipping the chapter). They read by a string key, which the rule does not judge; I did not change them without a test.

## Checks

| Command | Result |
| - | - |
| `pnpm lint:eslint --format=json packages/server/src packages/showcase-plugins/src` (2051 files) | 0 findings |
| `pnpm lint:eslint --format=json packages/showcase-plugins` (13 files, card-atlas included) | 0 |
| `pnpm lint:eslint:changed` (218 files) | 1 error: `packages/client/src/features/user-admin/lib/share-model.ts:157` (predicate, sw20's client package); none in my files |
| `pnpm typecheck packages/server/tsconfig.json tsconfig.node.json packages/contracts/tsconfig.json packages/inference/tsconfig.json` | exit 0 (includes `tsconfig.router.json`) |
| `pnpm depcruise` | no violations (11504 modules) |
| `pnpm knip`, `pnpm knip:prod` | exit 0 (5 pre-existing tag hints in `transport/trpc/context.ts`) |
| `pnpm test` over assets, plugin, rpg, search, buddy, connection, entry, foundation, infra/extraction, infra/auth, primitives, contracts identity and assets (337 files) | 333 passed, 3 failed files (8 tests): the release-built showcase bundle `card-atlas` was stale in my worktree's `dist`. After `pnpm --filter @orb/showcase-plugins build` (dist is untracked; `release-entries.json` unchanged) those 3 files pass (13 of 13) |
| `pnpm test tests/server/domain/chat/assembly tests/server/domain/chat/engine` | 76 files, 360 tests passed |

## Owed and open

- A red proof for the `DATA_LAYOUT_SKIP` cases: the orchestrator can revert the one read in `foundation/data-layout/index.ts` on a scratch tree.
- `share-model.ts:157` is the one remaining finding on the changed set (client, sw20's package; not merged here).
- The inference/contracts `connectionNotFoundMessage` ruling is ra17's; server `connection/contract/errors.ts` passes `String.raw` per the coordinator.
- Whole-tree `pnpm lint:eslint:parts`, whole-tree typecheck and the CT suites are not run (orchestrator's).
