# sw20: packages/client and packages/ui to zero on the vocabulary rules (5308, 5309)

## Counts

`pnpm lint:eslint packages/client/src packages/ui/src` (JSON, scratch `sw20-*.json`):

| Point | client | ui | rules |
| - | - | - | - |
| Start, after merging ra17 `6cf8e8b065` | 83 | 33 | closed-vocabulary 50 (client 36, ui 14), no-inline-union-alias 66 (client 47, ui 19) |
| After the sweep, before ra17's rule fixes | 0 | 2 | the two Omit-in-`extends` false positives |
| After merging ra17 `7d17bcbef7` (merge `cf07be602d`) | 0 | 0 | none |

Sweep commit `4b51e1f698`, merge commit `cf07be602d` (tip). One conflict in
`use-add-document-commit.tsx` (my `UploadResult["outcome"]` against ra17's `UploadOutcome`): took ra17's.

## Survey

Whole-tree rule runs stand in for structural scans (the rules are the search), as ra17 did. Per site I read the
declaration, then its readers with `rg` over `packages tests`; the codegraph index was built
(`scripts/worktree-codegraph-index.sh`) and `codegraph affected` returned 1279 test files (barrel noise), so test
selection used import and basename matching (285 files, 24 Node and 261 CT).

## What changed, by rule

Partial tables (7): `RULE_UNSET_EFFECTS` and `ROLE_SETTING_IDS` total with null rows, readers take `?? undefined` or
`null`; `SPEND_ROLE_TASKS` names its subset (`SpendRoleCapability`); the two card-label subsets are total over a named
`Extract` subset; `shell-store` override copy has an inferred type; `class-merge` conflict relation is a list of pairs
(drops an `Object.entries(...) as` cast).

String tables (21): keep keys under `satisfies`, open keys read with `readOwnKey` (vendor labels, chip labels, escapes,
glyph and condition maps, retired-section heals, block insertions, platform-shims, seed vars, zip entries), the nine
markdown `components` tables `satisfies NonNullable<StreamdownProps["components"]>`, hint overlays `satisfies HintOverlay`,
`D20_ATTRIBUTES`, post-event-source headers (a literal with a conditional spread), the shiki loaders.

Predicates (5): built from tuples (`STATED_REFUSAL_CAUSES`, `SHARE_START_REFUSALS`, `UNOFFERED_KINDS`,
`STARTABLE_WORKLOAD_KINDS`); den-room-picker's predicate is gone because the `Select` is typed by its items.

Loose reads (10): needle-meter and `plugin-bundle` read open bags by `readOwnKey`; memory-tuning draft is total over
`MemoryDefaultsBoundKey` (the rate-limits section's own pattern); `readout-parts` reads trait words through a generic axis
(`carriedLineOf<A>`), so a renamed trait fails `tsc`; `bug-report-capture` builds each branch's slices as one literal;
`clamp.ts` and `seed-palette.ts` read CSS-var bags by `readOwnKey` and drop two `as` widenings.

Inline unions (66 findings, 21 pairs): derived where a value flows (checker evidence in the slot or the call):
list-row steps (flows into `ListRow` props and variants), `PixelSceneRest` (client `DenFixedSlotPlace.rest` is passed to
`PixelSceneSlot`), `MessageWindowCursor["kind"]` (assigned to the `listMessages` cursor), `UploadOutcome` (ra17's name),
`AppearanceSettings["avatarAspect"|"avatarRing"]` (the rows take them from `useMessageAppearance`), `MacroDiagnostic["severity"]`
(the readout fills the map from `entry.severity`), `StackProps["arrival"]` (both hooks return it into `Stack arrival`),
`SurfacePolarity` (`colorSchemeFor` returns `surfacePolarity(...)`, `BubbleScope.colorScheme` takes `solved.colorScheme`),
`StoppablePhase` (`Extract<TurnSlot["phase"], ...>`, the value `markStopping` returns), `PressDirection` (flows into
`pressForPage`), `CorpusMomentDestination`.
Named apart, no value flows between the spellings: toggle, toggle group and row-toggle semantics, `WaystoneCloudTone`,
`SyntaxThemeType`, `ToastRole` (client `LocateRow` role is `Extract<AriaRole, ...>`), `PackView`, `LocalSourceKind`,
`PanelEdgeSide`, `DisplayPassCut`, `ControlOverflowNoun`. `Extract<Tone, "warning" | "destructive">` in two unrelated
features (login notice, regex status).

## False positives reported to ra17 (fixed at `228f12e972` and `7d17bcbef7`)

1. `interface X extends Omit<VariantProps<...>, "tone" | "ink">` (icon.tsx, toggle.tsx): fixed by ra17.
2. Library-typed table (`NonNullable<StreamdownProps["components"]>`): ra17 narrowed the exemption; my nine `satisfies` tables stay.
3. A record seeded by one static key and written later (`derive-vars.ts`): ra17 now exempts it; I had moved the row
   to an assignment, which is also fine.

## Behavior and visible changes (for the UX pass)

No visible change is intended. Behavior notes:
- shiki `supportsLanguage("constructor")` was true (`in` reads the prototype); it is now `Object.hasOwn`, so false. Same
  class: `readOwnKey` on user-typed fence languages, retired section ids from storage, vendor slugs, macro names.
- Den room select: the select reports `null` when cleared; the old predicate dropped it, now an explicit `value === null` return.
- `readout-parts` axis lines: a trait with a `null` word still draws no line; a trait with no row would now be a type error, not a silent skip.
- `workloads-model`: `isStartableWorkloadKind` reads a derived list (runnable then maintenance); same members as before.
- Memory tuning draft no longer needs `?? ""`; its initial values are unchanged.
- Bug report capture: key order of `slices` unchanged (console errors, queries, bus, motion, flags, renders).

## Checks

| Command | Result |
| - | - |
| `pnpm lint:eslint packages/client/src packages/ui/src` (post merge `cf07be602d`) | 0 findings, 0 warnings |
| `pnpm typecheck packages/client/tsconfig.json packages/ui/tsconfig.json tsconfig.tests-dom.json` (after the sweep) | clean |
| Same three configs after merging `7d17bcbef7` | see the hand-back card |
| `pnpm test` 25 files (24 listed below plus `bug-report-bundle.dom`) | 25 passed, 252 tests |
| `pnpm test:ct` 261 files, CT_PORT 47231 | 1856 passed, 16 failed. 10 history-pager and 1 provenance failures were my mid-run commit (the working-tree guard reported 90 removed paths; I committed while the run was live). Rerun of those 3 files on a clean tree: 157 passed. 6 Atlas failures: "release-built showcase bundle card-atlas is stale" (ra17's card-atlas change against `release-entries.json`; not this lane's files) |
| `pnpm biome check` on the 90 changed files | clean |

Node test files (by path): post-event-source, press-for-page, den-rooms, use-library-import, import-notes, preview-kind-line,
progress-view, model-list-copy, platform-polyfills, prompt-macros, warning-notice, bug-report-bundle (client);
class-merge, class-merge-trace, theme-scope clamp, crossover-base, emit-surface, inactive-opacity, input-border,
seed-accent, seed-palette, tone-knobs, wire-subset-of-render (ui); css-homes.repo.

CT list: `sw20-ct.txt` in the scratchpad (261 files under tests/client and tests/ui that import a touched module).

## Not run, owed to the orchestrator

Whole-tree `pnpm depcruise`, `pnpm knip`, whole-tree `lint:eslint:parts`. The new exports are type-only
(`PanelEdgeSide`, `PressDirection`, `StoppablePhase`, `ControlOverflowNoun`, `CorpusMomentDestination`, `PixelSceneRest`,
`LocalSourceKind`, `PackView`, `DisplayPassCut`, `SpendRoleCapability`): knip may ask which are used outside their
file. `PanelEdgeSide`, `PressDirection`, `StoppablePhase`, `ControlOverflowNoun`, `CorpusMomentDestination`,
`PixelSceneRest` and `SpendRoleCapability` are imported elsewhere; `LocalSourceKind`, `PackView`, `DisplayPassCut` are
imported by one other file each.

## Re-merge at tip cdb6c26564 (ra17 05ea537995, then main 78ba9b765f; no conflicts)

| Command | Result |
| - | - |
| `pnpm lint:eslint packages/client/src packages/ui/src` | 0 findings, 0 warnings (`share-model.ts:157` is not a finding: its predicate reads `SHARE_START_REFUSALS`) |
| `pnpm --filter @orb/showcase-plugins build` | built 9 bundles, before the CTs |
| `pnpm typecheck packages/client/tsconfig.json packages/ui/tsconfig.json tsconfig.tests-dom.json` | clean |
| `pnpm test:ct` 261 files (`sw20-ct.txt`), CT_PORT 47234 | 1872 passed, 0 failed; the 6 Atlas reds were the stale local showcase build |
