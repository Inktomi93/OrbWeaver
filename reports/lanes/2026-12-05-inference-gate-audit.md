# Inference gate audit: do depcruise and knip make a wrong shape impossible?

Lane: investigation only, on `wt/agent-af40738a89cac11c0` at `18a79c47cd`. No config or product change is committed; every plant and measurement edit was removed and `git status --short` was empty before this report was written.

Outcome: the package direction, the tier order between named areas, the backend seal and the credential firewall hold for every direct edge. Six shapes leak: all of them are a hop through a file no rule classifies (a loose root file, an unclassified area, a loose `backends/*.ts` file, the package's own door), a relative import into another module's internals, or a tooling deep read. Five of the six cost zero existing sites to close. Knip holds on every case but one: a dead type forward is invisible when a used export's signature names the type. That is knip's built-in `isReferencedInUsedExport`, not `ignoreExportsUsedInFile`; the alias audit's suspicion is refuted.

## HELD / LEAKED

Each leak was planted twice, in different files and targets (batch 1 and batch 2 or 3). "Rule" is the rule that fired, read from the `err-long` output.

| # | Case | Plant (from → to) | Rule that fired | Verdict |
| - | - | - | - | - |
| 1a | server relative deep import | `server/src/domain/connection/zzgp-deep-rel.ts` → `inference/src/roles/executor.ts` | `providers-public-surface-only` | HELD |
| 1b | server bare `@orb/inference/src/...` | `zzgp-deep-bare.ts` → `@orb/inference/src/roles/executor.ts` | `not-to-unresolvable` (exports map has only `.`) | HELD |
| 1c | tests relative deep import, no reach row | `tests/inference/zzgp-internal.test.ts` → `roles/executor.ts` | `tests-providers-public-surface-only`, `tests-inference-front-doors-only` | HELD |
| 1d | tests bare deep import | `tests/inference/zzgp-bare.test.ts` → `@orb/inference/src/...` | `not-to-unresolvable` | HELD |
| 1e | tooling bare deep import | `tooling/src/zzgp/bare-deep.ts` → `@orb/inference/src/catalog/detect.ts` | `not-to-unresolvable` | HELD |
| 1f | tooling relative into `backends/` | `tooling/src/zzgp/rel-backend.ts` → `backends/dispatch.ts` | `tooling-no-provider-families` | HELD |
| 1g | tooling relative into any other internal | `tooling/src/zzgp/rel-catalog.ts` → `catalog/detect.ts`; `rel-identity.ts` → `identity/model-key.ts`; `rel-roles.ts` → `roles/executor.ts` | none | LEAKED (law permits it, see fork F1) |
| 2a | client imports inference | `client/src/lib/zzgp-inference.ts` → `inference/src/index.ts` | `client-cake` | HELD |
| 2b | ui imports inference | `ui/src/lib/zzgp-inference.ts` → `inference/src/index.ts` | `ui-cake` | HELD |
| 3a | inference → server | `identity/zzgp-server.ts` → `server/src/index.ts` | `inference-cake` | HELD |
| 3b | inference → db | `identity/zzgp-db.ts` → `db/src/index.ts` | `inference-cake` | HELD |
| 3c | inference → workbench | `identity/zzgp-workbench.ts` → `workbench/src/index.ts` | `inference-cake` | HELD |
| 3d | inference → client | `identity/zzgp-client2.ts` → `client/src/lib/account-field-names.ts` | `inference-cake` | HELD |
| 3e | inference → tooling | `identity/zzgp-tooling.ts` → `tooling/src/floor/paths/exact-path-pattern.ts` | `packages-no-tooling` | HELD |
| 4a | floor → wire | `identity/zzgp-floor-wire.ts` → `backends/dispatch.ts` | `inference-floor-below-wire` | HELD |
| 4b | floor → shell | `plan/zzgp-floor-shell.ts` → `roles/index.ts`; `contract/zzgp-floor-catalog.ts` → `catalog/index.ts` | `inference-floor-below-wire` | HELD |
| 4c | floor → shell, type-only | `contract/zzgp-type-only.ts` `export type *` from `roles/index.ts` | `inference-floor-below-wire` | HELD |
| 4d | wire → shell | `backends/google/zzgp-wire-shell.ts` → `route/index.ts` | `inference-backends-floor-only` (and `package-parent-climb`) | HELD |
| 4e | shell order reversed | `catalog/zzgp-shell-reverse.ts` → `roles/`; `resolve/zzgp-shell-reverse2.ts` → `roles/` | `inference-catalog-below-route`, `inference-resolve-below-roles` | HELD |
| 4f | floor order reversed | `contract/` → `plan/tokens.ts`; `identity/` → `capability/`; `capability/` → `plan/tokens.ts` | `inference-contract-below-identity`, `inference-identity-below-capability`, `inference-capability-below-plan` | HELD |
| 4g | floor → shell through a loose root file | `capability/zzgp-launder.ts` → `zzgp-root.ts` → `roles/`; `contract/zzgp-launder2.ts` → `zzgp-root2.ts` → `catalog/` | none | LEAKED |
| 4h | floor → shell through the package's own door | `contract/zzgp-door-launder.ts` → `../index.ts`; `identity/zzgp-door-launder2.ts` → `#src/index.ts` | none | LEAKED |
| 5a | backend → sibling backend internals | `backends/google/zzgp-sibling.ts` → `openai-compat/tokens.ts` | `infra-strategy-isolation` | HELD |
| 5b | backend → sibling through a loose `backends/*.ts` file | `google/zzgp-via-shim.ts` → `backends/zzgp-shim.ts` → `anthropic-messages/model.ts`; `openai-compat/zzgp-via-shim2.ts` → `zzgp-shim2.ts` → `google/index.ts` | none | LEAKED |
| 6a | sibling backend → agent-sdk, direct | `google/zzgp-agent-sdk.ts` → `agent-sdk/env.ts` | `credential-firewall-openrouter-not-agent-sdk`, `infra-strategy-isolation` | HELD |
| 6b | sibling backend → agent-sdk, through a loose file | `v4/zzgp-via-shim3.ts` → `backends/zzgp-shim3.ts` → `agent-sdk/env.ts` | `credential-firewall-openrouter-not-agent-sdk` (reachable) | HELD |
| 7 | new loose root module in `src/` | `zzgp-root.ts`, `zzgp-root2.ts` (each imported) | none | LEAKED |
| 8 | unclassified new area directory | `zzgparea/index.ts` → `roles/`, read by `identity/` through `#zzgparea`; `zzgparea2/` → `route/`, read by `plan/` | none in depcruise; `tests/tooling/native-inference-area-classification.test.ts` fails, but no gate runs it | LEAKED |
| 9a | `#src/` into another module's internals | `roles/zzgp-src-cross.ts` → `#src/capability/record.ts` | `package-subpath-crossing` | HELD |
| 9b | the same edge spelled relative | `roles/zzgp-rel-cross.ts` → `../capability/record.ts`; `route/zzgp-rel-cross2.ts` → `../identity/route-key.ts` | none | LEAKED |
| 10 | test reads an inference internal with no row | case 1c | `tests-providers-public-surface-only` | HELD |

Knip:

| # | Case | `pnpm knip` | `pnpm knip:prod` | Verdict |
| - | - | - | - | - |
| K1 | inference entry is `src/index.ts` (and `src/deps.ts`) | entry set is `packages/inference/src/index.ts` only (`knip --debug`); `deps.ts` is a reached module, so its exports are judged like any internal file | same | HELD for `index.ts`; `deps.ts` is not an entry, which is stricter and fits its deletion |
| K2 | knip's default glob `src/{index,cli,main}.ts` adds hidden entries | planted `src/main.ts` (side-effect import only): not reported; `src/cli.ts`: file not reported, only its export | same | LEAKED |
| K3 | unused export in an inference file | `zzgpUnusedValue` reported | reported | HELD |
| K4 | dead type forward, type named only by a private function | `export type { UnpinnedRoutes } from "#src/contract/resolved.ts"` in `route/select.ts`: reported | reported | HELD |
| K5 | dead type forward, type named by a used export's signature | `export type { Resolved } from "#src/contract/resolved.ts"` in `route/select.ts` (`routeRefusalError` names `Resolved`): not reported; real site `backends/anthropic-messages/chat.ts:476` `AnthropicChatDeps`: `--trace-export` prints "(no imports found) ✓" | not reported | LEAKED |
| K6 | dead pure type forward, file never names the type | `export type { ChatRequest as ZzgpPureForward }` in `catalog/rows.ts`: reported | reported | HELD |
| K7 | unused dependency in `packages/inference/package.json` | `yaml` reported | reported | HELD |
| K8 | export used only by a test | `zzgpTestOnly` read by `tests/inference/catalog/zzgp-knip.test.ts`: not reported (tests are consumers) | reported | HELD |

### Why K5 leaks: the `ignoreExportsUsedInFile` hypothesis is refuted

- K4 and K5 sit in the same file, both re-export from `#src/contract/resolved.ts`, and both types are imported and used in the file. Only K5 is silent, in both modes. The default mode has no `ignoreExportsUsedInFile` for `packages/inference` (`knip.ts:111-117`), so that option cannot be the cause.
- The cause is `isReferencedInUsedExport` in `node_modules/knip/dist/graph/analyze.js:29-55`, called at `:192`. Knip 6.42.1 skips an export when another export of the same file that is itself referenced names it in its declaration (`referencedIn`, collected in `node_modules/knip/dist/typescript/get-imports-and-exports.js:360`). The forward `export type { X } from` and the local `import type { X }` share the identifier, so the used function's signature keeps the forward alive. No knip option turns this off for `type`/`interface` exports in the default view; `shouldCountRefs` only gates it the other way.
- So the 47 forwards the alias audit found pass both modes for this reason. Knip cannot be configured to see them.

## Measured fixes

Each proposed depcruise rule was added to the worktree config under a `zzgp-measure-*` name, run whole-tree on the clean tree, then run again with one plant per leak class to prove it fires. The edit was then removed.

| Proposed rule | Existing sites | Fires on the plants |
| - | - | - |
| `inference-area-classified`: `to` any `packages/inference/src/` path outside `INFERENCE_AREAS` and the two root files `index.ts`, `deps.ts` | 0 | yes: `zzgparea` via `identity/`, `zzgp-root.ts` via `capability/` |
| `inference-no-own-door`: `from` `INFERENCE` `to` `${INFERENCE}index\.ts$` | 0 | yes: `contract/zzgp-door-launder.ts` |
| `inference-wires-below-backends-root`: `from` `backends/[^/]+/` `to` `backends/[^/]+\.ts$` | 0 | yes: `google/zzgp-via-shim.ts` |
| `tooling-inference-front-door-only`: `from` `^tooling/` `to` `INFERENCE` `pathNot` `index\.ts$` | 0 (`rg` over `tooling` and `scripts` for an import from `packages/inference/src` or `@orb/inference/`: no match; 9 files name the path only in strings and configs) | yes: `tooling/src/zzgp/rel-catalog.ts` |
| `package-subpath-crossing` widened to `local` dependencies (relative imports), same `from`, `to` and leaf exceptions | 416 whole-tree: inference 241, contracts 63, ui 34, client 31, db 28, server 19 | yes: `roles/zzgp-rel-cross.ts`, and `backends/zzgp-shim.ts` → `anthropic-messages/model.ts` |
| knip: `entry: []` on `packages/inference` | 0 (both modes green on the clean tree; `entry: ["src/index.ts!"]` instead raises a "redundant entry pattern" hint, which `treatConfigHintsAsErrors` fails) | yes: `src/cli.ts`, `src/main.ts`, `src/zzgp-loose.ts` all reported as unused files in both modes |
| type forwards outside a door (ast-grep `export_statement` with a `source`, regex `^export type \{`) | inference 85 forwards, 45 in non-door files; repo-wide non-door: server 47, client 5, ui 3 (+1 `.tsx`), db 2, plugin-toolchain 1 | structural match, so it fires by construction; scan counts in the survey |

Inference relative crossings by target: `backends/http` 121, `backends/wire` 54, `backends/v4` 27, `capability` 13, `catalog` 7, `roles` 7, other wires 9. By importer: wires 174, `index.ts` 22, `resolve` 16, `catalog` 16, `route` 4, `roles` 3, `plan` 1, loose `backends/*.ts` 1. The three shared seams `backends/http/`, `backends/wire/` and `backends/v4/` have no `index.ts`, so a relative path is the only legal way in today: the `#src/` spelling of the same edge is refused (case 9a, and the "the inside of one wire" row of `tests/tooling/native-inference-area-classification.test.ts`).

## Ruling forks

- F1 tooling deep reads. `docs/law/Tier-3b-Providers.md` §12 gives tooling "its own narrower half": only `backends/` and `contract/` are closed. The brief treats any tooling deep import as a defect. Today tooling has zero deep imports, so closing it costs nothing. Default: close it and amend §12 in the same commit. Deadline: the next gate item that touches `.dependency-cruiser.ts`.
- F2 shared-seam doors. ADR 0015 says every importable module is a directory with `index.ts`, and Core-0 §1 says another module is entered only through its front door. The three seams have no door, and 202 relative imports reach their files. Two answers: give each seam an `index.ts` (ADR-consistent, a codemod over 202 sites), or rule the seams grouping directories like `contract/` (ADR 0015 forbids widening its exceptions by analogy, so that needs an explicit ruling). Default: seam doors. Deadline: before the widened `package-subpath-crossing` lands.
- F3 ADR 0015 overclaims. It says the consequential loose-root case "is caught by knip ... and by the package-door rules in `.dependency-cruiser.ts`". Knip catches an unreferenced loose file only; an imported loose root file passes every gate (cases 4g, 7). The ADR text needs the new rule named, or the claim cut.

## Item drafts

1. Title: A floor or wire file cannot reach the shell through a tier-free file. What: dependency-cruiser checks tier edges only between named areas, so a loose root file (`src/zzgp-root.ts`), an unclassified area (`src/zzgparea/`) or the package door (`src/index.ts`) relays a floor → shell edge with no violation (cases 4g, 4h, 7, 8; plants in this report). Add `inference-area-classified` built from `INFERENCE_AREAS` plus the two root files, and `inference-no-own-door`; build the tier rules from one tier table so a new area must name its tier. Why: the filing rule (`docs/plans/model-facts/design.md`) says the floor imports kit, contracts and itself; today it holds only for direct edges, and ADR 0015 claims a gate that does not exist (F3). Done: both rules on at zero existing sites (measured 0 and 0); each of the four plant shapes fails `pnpm depcruise` with the new rule's name; ADR 0015's enforcement sentence names the rule; `tests/tooling/native-inference-area-classification.test.ts` either joins `repo-integrity` in `lefthook.yml` or is deleted as redundant with the rule.
2. Title: A wire cannot reach a sibling wire through a loose backends file. What: `infra-strategy-isolation` matches `backends/<wire>/` on both sides, so `google/x.ts` → `backends/shim.ts` → `anthropic-messages/model.ts` passes (case 5b, two plants). Add a rule refusing a wire directory's import of a loose `backends/*.ts` file. Why: Tier-3b §11 invariant 2 says no backend imports another; the loose files `dispatch.ts` and `providers.ts` sit above the wires. Done: rule on at zero sites (measured 0); both plant shapes fail; the agent-sdk path stays covered by the reachable firewall (case 6b HELD).
3. Title: A module enters another module only through its door, in any spelling. What: `package-subpath-crossing` judges only `aliased-subpath-import`, so `../capability/record.ts` passes where `#src/capability/record.ts` is refused (case 9b, two plants). Widen the rule to `local` dependencies. Measured 416 sites: inference 241 (202 into the doorless seams, see F2), contracts 63, ui 34, client 31, db 28, server 19. Why: Core-0 §1 rules one door per module; today the rule reads the spelling, not the edge. Done: F2 ruled; the sites move to doors by codemod, one batch per package; the widened rule is on at zero; the plant shapes fail.
4. Title: Tooling reads inference only through its front door. What: `tooling-no-provider-families` closes `backends/` and `contract/` only; `tooling/src/x.ts` → `catalog/detect.ts`, `identity/model-key.ts` or `roles/executor.ts` passes (case 1g, three plants). Why: Tier-3b §11 invariant 4 makes `.` the whole public surface; tooling has zero deep imports today. Done: F1 ruled; `tooling-no-provider-families` widened to every path but `index.ts` (or replaced); Tier-3b §12 updated in the same commit; the plants fail.
5. Title: Knip judges every inference root file. What: the inference workspace inherits knip's default entry glob `src/{index,cli,main}.{ts,...}`, so a new `src/main.ts` passes both modes and a new `src/cli.ts` is never reported as an unused file (case K2). Set `entry: []` on `packages/inference` in `knip.ts`; the exports map still supplies `src/index.ts`. Why: ADR 0015 allows exactly `index.ts` and `deps.ts` at the package root. Done: `entry: []` landed; `pnpm knip` and `pnpm knip:prod` green on the clean tree (measured); planted `src/cli.ts` and `src/main.ts` reported as unused files in both modes. Follow-up: check `packages/kit`, `packages/contracts`, `packages/db`, which also have no explicit `entry` (not measured here).
6. Title: A type forward outside a door fails lint. What: knip's built-in `isReferencedInUsedExport` keeps a dead `export type { X } from` alive whenever a used export of the same file names `X` (K5, refuting the `ignoreExportsUsedInFile` hypothesis). No knip option changes it. Add an ESLint `no-restricted-syntax` selector for `ExportNamedDeclaration[exportKind="type"][source]` over non-door files (door: a module's `index.ts`, a file directly under a grouping directory, the two inference root files). Measured non-door forwards: inference 45, server 47, client 5, ui 4, db 2, plugin-toolchain 1. Why: one home per type (AGENTS.md); each forward is a second door to a `contract/` type that no gate can see. Done: the alias audit's forward deletions land; the selector is on at zero for inference, with the other packages' sites filed per package; a planted forward in a wire file fails `pnpm lint:eslint`.

## Survey

- CodeGraph: not run. No code symbol was changed; the subject is two root configs, read in full where they touch inference (`knip.ts` lines 1-261; `.dependency-cruiser.ts` lines 1-480, 1280-1420, 2055-2095, 2600-2868 and every `inference`/`INFERENCE` hit).
- ast-grep, rule `export_statement` with a string `source` and regex `^export type \{`, over `packages`: `-l ts` (rule language typescript) scanned 4165 files, 581 matches; `-l tsx` scanned 1106 files, 1 match (`packages/ui/src/charts/bar-list/bar-list.tsx`).
- `rg` for an import from `packages/inference/src` or `@orb/inference/` in `tooling` and `scripts`: 0 imports. Positive control: 9 files name the path in strings, configs or the ledger.
- Law read: AGENTS.md "Package direction" and "Where code goes"; `docs/adr/0015-every-importable-module-directory-module.md`; `docs/law/Tier-3b-Providers.md` §11-§12; `docs/law/Core-0-Architecture-and-Structure.md` §1 and the directory-module paragraph; `docs/plans/model-facts/design.md` filing rule; `reports/lanes/2026-12-05-inference-alias-audit.md` kind 1c.

## Commands and results

| Command | Result |
| - | - |
| `pnpm depcruise`, baseline | exit 0, no violations, 10829 modules, 55 s |
| `pnpm depcruise`, batch 1 (30 plants) | exit 25, 25 errors; silent: tooling `rel-catalog`, root launder, shim, unclassified area, relative crossing |
| `pnpm depcruise`, batch 2 (17 plants) | exit 6, 6 errors; silent again: tooling `rel-identity` and `rel-roles`, root launder 2, shim 2, area 2, relative crossing 2, test reach of a listed file (see notes) |
| `pnpm depcruise`, batch 3 (2 plants) | exit 0: both own-door launders silent |
| `pnpm depcruise` with five `zzgp-measure-*` rules, clean tree | 416 errors, all `zzgp-measure-relative-crossing`; the other four rules 0 |
| `pnpm depcruise` with the measure rules and 9 control plants | 423 errors: 7 new, one per leak class plus the shim's own crossing |
| `pnpm test:tools tests/tooling/native-inference-area-classification.test.ts` with `src/zzgparea/` planted | exit 1, 2 failed, 10 passed |
| `lefthook.yml` `repo-integrity` and `.github/workflows` | neither runs that test |
| `pnpm knip` / `pnpm knip:prod`, baseline | exit 0 / exit 0 (5 tag hints, unchanged) |
| `pnpm knip` / `pnpm knip:prod` with K3, K4, K6, K7, K8 planted | exit 1 / exit 1; findings as in the knip table |
| `pnpm knip` / `pnpm knip:prod` with K4 and K5 planted | exit 1 / exit 1; only `UnpinnedRoutes` reported |
| `pnpm exec knip --trace-export AnthropicChatDeps --workspace packages/inference` | the `chat.ts` forward: "(no imports found) ✓" |
| `pnpm exec knip --debug --workspace packages/inference` | entry paths: `packages/inference/src/index.ts` only |
| `pnpm knip` / `pnpm knip:prod` with `src/cli.ts`, `src/main.ts`, `src/zzgp-loose.ts` | only `zzgp-loose.ts` reported as a file, plus the `cli.ts` export |
| same with `entry: ["src/index.ts!"]` | clean tree: default mode exit 1 on a "redundant entry pattern" hint |
| same with `entry: []` | clean tree exit 0 / 0; plants: all three reported as unused files in both modes |
| `pnpm install --offline` after removing the K7 dependency | restored `pnpm-lock.yaml`; `git status --short` empty |

## Notes

- Deep `@orb/inference/...` imports are refused by `not-to-unresolvable` and, per Tier-3b §11 invariant 1, by `tsc` TS2307; the named door rule never sees them because resolution fails first.
- `TEST_CONSTANT_HOMES` grants a file to every suite, not to one suite: `tests/server/domain/connection/zzgp-reach.test.ts` reading `identity/model-key.ts` passes. Spine-Testing §9 lets any test import a constant from its production home, so this is not counted as a leak.
- A planted `package.json` dependency makes the next `pnpm` script reinstall and rewrite `pnpm-lock.yaml`; remove the dependency and run `pnpm install --offline` to restore it.
- Whole-tree checks owed by the orchestrator: none for this report; the drafts above each name their own floor.
