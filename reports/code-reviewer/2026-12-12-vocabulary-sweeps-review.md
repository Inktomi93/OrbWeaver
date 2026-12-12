# Review: sw20 and sv21 vocabulary sweeps (5308, 5309)

Verdict: blocking on one P2 in sw20 (a stale coupled text reader in snap tooling). sv21 is clean of P1/P2.

Scope: sw20 sweep commit `4b51e1f698` (branch `wt/agent-a8d8e3bfad60c0a25`, tip `cdb6c26564`); sv21 sweep commit `a21af85980` (branch `wt/agent-a2b48adfcea23a652`). By the time of the test runs, sv21 had merged main (`476a0ce57a`) and sw20 (`b69abda896`), so the checks below ran on that merged tip unless marked otherwise. Read-only review; no production file was edited.

## Verdicts

| Lane | Claim | Verdict |
| - | - | - |
| sw20 | client and ui at zero on both rules | CONFIRMED (2602 files linted, 0 messages of any rule) |
| sw20 | no behavior change except the named ones | REFUTED: `pnpm snap` refuses the retired sections `/worldInfo` and `/analytics` (F1) |
| sw20 | named changes (shiki `constructor`, den null clear, axis trait row) correct | CONFIRMED correct; shiki and den have no test (F3) |
| sw20 | one home per union, no escapes | CONFIRMED with P3 notes (F4, F5) |
| sv21 | server and showcase-plugins at zero on both rules | CONFIRMED (2051 files linted, 0 messages) |
| sv21 | no behavior change except the named ones | CONFIRMED (reader sweep below, 91 server test files green) |
| sv21 | `DATA_LAYOUT_SKIP` cases would fail on the old source | CONFIRMED from the old source (below) |
| sv21 | `levelValue` drops no line either way | CONFIRMED (the filter is `ringLineLevel(record) < query.minLevel` in `foundation/observability/debug/routes.ts`; a function compares false, so nothing was excluded) |
| sv21 | rpg `KEYED_ARRAYS` "a test cannot name it" | REFUTED as stated; fix itself correct (F3) |
| sv21 | new homes (`AUTH_FALLBACKS`, `BuddyBranchStart`, `AuthorsNoteEdge`, `NON_PORTABLE_CANON` rows) | CONFIRMED: no leftover spelling, no sideways import |

## Findings

### F1 (P2, blocking, sw20): snap's text reader of `RETIRED_SECTION_HEAL` no longer matches

`tooling/src/snap/lib/section-ids.ts` `knownRouteSections` reads the client source as text with:

```ts
/export const RETIRED_SECTION_HEAL: Readonly<Record<string, SectionId>> = \{(?<body>[^}]*)\}/u
```

sw20 changed `packages/client/src/state/section-ids.ts` to `export const RETIRED_SECTION_HEAL = { ... } satisfies Readonly<Record<string, SectionId>>;`. The regex misses, the `?? ""` swallows the miss, and the retired ids drop out of the known sections. As a result, `pnpm snap /worldInfo` (and `/analytics`) now refuse with "unknown section".

Repro: `pnpm test:tools tests/tooling/snap/ops/parse.test.ts`.
- sw20 tip `cdb6c26564`: exit 1, "a live section, a retired-but-healed section ... parse clean" fails with `/worldInfo: expected [ 'route "/worldInfo" names the unknown section "worldInfo" ...' ] to deeply equal []`.
- sv21 merged tip `b69abda896`: same failure.
- main: exit 0, 12 of 12.

Why the lane missed it: `test:tools` is outside `pnpm test`, and `codegraph callers RETIRED_SECTION_HEAL` lists only `shell-store.ts` and `resolveSectionPath`. Only a literal `rg` finds the text reader.

Fix options:
- Update the regex.
- Better, make the reader throw "the reader rotted" when the heal table is not found, as it already does for `SECTION_IDS`. The silent `?? ""` is why this failed quietly.

Class sweep: `rg` over `tooling scripts tests docs .claude` for every table either lane reshaped found no other text reader. `tests/tooling/floor/instrument/argv.test.ts` reads `SECTION_IDS` as text, which was not changed.

### F2 (none): `DATA_LAYOUT_SKIP` red proof

sv21 could not show the new cases red. From the old source (`git show a21af85980~1:packages/server/src/foundation/data-layout/index.ts`, `parseSkip`):
- `LEGACY_ENTRIES[name]` for `constructor`, `toString` and `__proto__` is `Object`, `Function.prototype.toString` and `Object.prototype` respectively.
- `entry.keptBy` is `undefined`, and `undefined !== null`, so the first branch throws "names constructor, which it cannot keep: set undefined to keep ./data/constructor where it is ...".
- That message does not contain "not a legacy entry", so each of the three `toThrow("not a legacy entry")` cases fails on the old source.

Scratch model `vocr-probe.mjs` confirmed the branch taken for all three names. The new test is a real red case. It is not a finding.

### F3 (P3, both): named behavior changes without a test

- sw20 shiki `supportsLanguage("constructor")`. The old answer was `true`, and `highlightAsync` then called `LANGUAGE_LOADERS["constructor"]()`, which is `Object()` and returns `{}` with `default` undefined, then passed that to `loadLanguage`. The new answer is `false`, which routes to plaintext. The fix is correct. No test names `MARKDOWN_SHIKI_PLUGIN` or `supportsLanguage` (rg over `tests`: 0 files).
- sw20 den room select null clear. The old predicate dropped `null` and any non-room value. The new code returns on `null`, and `SelectOption<RoomChoice>` types every other value. Behavior is equivalent. No test mounts `DenRoomPicker` (rg: 0 files).
- sw20 glyph maps (`matchTokens` and `resolveItemIcon` over model-authored names). The old code read the token `constructor` as the `Object` function, a truthy "icon". This is now fixed, and it is not named in the report.
- sv21 rpg `KEYED_ARRAYS` / `keyedPlaneOf`. The fix is correct; the old `KEYED_ARRAYS["constructor"].keyOf` was undefined, which is a TypeError in `mergeKeyedArray`. The report says "merge.ts is not exported through the rpg door, so a test cannot name it". That is refuted: tests import substrate modules by the `#server/` alias, for example `tests/server/domain/settings/substrate/merge.test.ts` imports `#server/domain/settings/substrate/merge.ts`. No test covers rpg `merge.ts` at all (rg `applyLockedPatch|rebasePatchOntoHead`: 0 files). Route this to the test plan that owns rpg.

### F4 (P3, both): tables moved from a `Readonly<...>` annotation to `satisfies Readonly<...>` lost `readonly`

`satisfies` checks the shape but does not give the binding that type, so these tables now have mutable inferred types:
- Exported: `LEGACY_ENTRIES`, `RETIRED_SECTION_HEAL`, `ITEM_ICON_CHOICES`.
- Internal: `LOG_LEVEL_VALUES`, `D20_ATTRIBUTES`, `CHIP_LABELS`, `VENDOR_LABELS`, `DECODED`/`ENCODED`, the three glyph maps, `CONTROL_ESCAPES`, `BLOCK_INSERTIONS`, `RETIRED_SECTION_CORPUS_MODE`, `LANGUAGE_LOADERS`.
- `KEYED_ARRAYS` has no `satisfies` at all, despite the sv21 report saying "kept under satisfies". Its rows are still checked through `keyedPlaneOf`'s return type.

No write site exists (rg for index assignment: none), so there is no effect today. The fix is `as const satisfies`, the inference rule's own spelling.

### F5 (P3, sw20): `MAINTENANCE_WORKLOAD_KINDS` narrows with a predicate that does not test what it claims

In `packages/client/src/features/workloads/lib/workloads-model.ts`, the filter is `(kind): kind is WireWorkloadKind => modes.bulk && !modes.singular && !modes.stub`. It never excludes `ROUTE_STARTED_WORKLOAD_KIND` or `BUDDY_BUILD_WORKLOAD_KIND`; it relies on both being `singular: true` today (`WORKLOAD_KIND_MODES` in `packages/contracts/src/workloads/axes.ts`). This is an unchecked narrowing, a cast in predicate form, and `isStartableWorkloadKind` now trusts it. Today it is true, so there is no effect. The sibling `RUNNABLE_WORKLOAD_KINDS` filter excludes both kinds by name. The maintenance filter should do the same.

## Checked and clean

- Lookups made total, and whether a missing key still means "unknown":
  - `RULE_UNSET_EFFECTS` (null rows, reader takes `?? undefined`).
  - `ROLE_SETTING_IDS` (`settingControlId` now tests `null`). Its readers per `codegraph callers` and rg are `connections-roles-section.tsx` and the CT at `platform-rule-action-groups.suite.ct.tsx:274` (`.generateImage`, which is non-null).
  - The legacy card tables: `legacyKeysOf` yields the same keys as the old spread `LEGACY_CARRIED_KEYS`, and Pygmalion `personality: []` equals the old missing row.
  - `HEALED_FIELDS`/`healOf` covers the same eight fields.
  - `ROUTE_WITHHELD_CODE` is read only inside the narrowed `case "image_withheld" ... "file_withheld"` arm.
- Iteration order:
  - The sv21 bug-report slices are in the same order, with the injected recorders still last.
  - The sw20 client slices are in the same order on both branches.
  - `LOGICAL_AXIS_CONFLICTS` pairs are in the same insertion order.
  - `MONTH_PATTERNS` is January to December, lowercase, `mo` = index + 1.
  - `NON_PORTABLE_CANON` rows are in the same order. The duplicate-table guarantee that object keys gave is still asserted by the `answered` duplicate check in `lifecycle-portability.int.test.ts`.
  - The blob and post-event-source header spreads keep the conditional header last.
- `in` to `Object.hasOwn`: every changed read takes an open string (a user fence language, model text, a stored id, a query value, zip entry names). None intended a prototype read. `plugin-grant-list` keeps `capability in SPEND_ROLE_TASKS` over the closed `PluginCapability`, which is harmless.
- One home:
  - No `"owner" | "deny"` type is left; only the prose comment in `foundation/env/record/index.ts` remains.
  - `"started" | "taken"` exists only in `BuddyBranchStart`, a two-state alias that Spine-TypeScript exempts.
  - `AuthorsNoteEdge` is the type `ChatInjection.noteEdge` already carries (`packages/contracts/src/chat/assemble.ts`).
  - `SHARE_START_REFUSALS` derives from both contract tuples.
  - No new server-domain sideways import.
  - The duplicated toggle/radio and light/dark tuples are the "coincident axes still get two tuples" case in `docs/law/Spine-TypeScript-and-Patterns.md`, so they are documented intent and not a finding.
- Escapes: none added in either diff (no ` as ` cast other than `as const`, no suppression, no `Partial<`). Removed casts: `class-merge` `Object.entries(...) as`, `seed-palette` x2, `share-model` x2, `portability-model`. No test was weakened. The lifecycle-portability edit keeps its `RULED-OUT` assertion.
- `FROZEN[` markers: none in the 118 changed files.

## Commands run

| Command | Result |
| - | - |
| `pnpm test:tools tests/tooling/snap/ops/parse.test.ts` (sw20 tip) | exit 1, 1 failed / 11 passed (F1) |
| same (sv21 merged tip `b69abda896`) | exit 1, same failure |
| same (main) | exit 0, 12 passed |
| `pnpm test` 13 server paths: data-layout, migrate-data-layout, lifecycle-portability, serde, observability, env, search, rpg, blob-served-type, databank-upload-extraction, buddy history, plugin install, assets (sv21 merged tip) | 91 files, 585 passed, 2 skipped |
| `pnpm test` sw20's 24 node files (sv21 merged tip) | 24 files, 248 passed |
| `pnpm lint:eslint --format=json packages/client/src packages/ui/src` (merged tip) | exit 0, 2602 files, 0 messages |
| `pnpm lint:eslint --format=json packages/server/src packages/showcase-plugins/src` (merged tip) | exit 0, 2051 files, 0 messages |
| `codegraph callers` on RETIRED_SECTION_HEAL, ROLE_SETTING_IDS, RULE_UNSET_EFFECTS, ITEM_ICON_CHOICES, LEGACY_ENTRIES, NON_PORTABLE_CANON, KEYED_ARRAYS, AUTH_MODE_DEFAULT_FALLBACK, confirmed by literal `rg` over packages, tests, tooling, scripts, docs | matched, except the snap text reader, which only rg found |
| `node vocr-probe.mjs` (scratch) | old/new own-key semantics for shiki, data-layout, levelValue, glyphs |

Not run: CTs (sw20 reported 1872/1872 at `cdb6c26564`), whole-tree typecheck, depcruise and knip (the orchestrator's).
