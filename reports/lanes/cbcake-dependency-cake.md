# Lane cb-cake: the explicit dependency cake, measured

Outcome: the whole-repo cake is drawn at every level below, and each level has a generated rule family measured on the real tree. The server layers with `ports`, the server entry, the inference backends, the ui areas, the package cake and the repo layers are at zero now and refuse a planted edge. Client feature buckets, contracts, db, the domain template and folder cycles in five areas need fixes or owner rulings first. Of the ESLint import rows, several are bare edges that dependency-cruiser holds at zero. One of them, `ui-variants-barrel-private`, never fires: its selector misses the `.ts` suffix, and the depcruise twin finds the site it should have refused.

Base: worktree `wt/agent-a0a92e1632dc819a9` at `5401fa4bee`. Candidate config: `reports/lanes/cbcake-candidate.dependency-cruiser.ts`. It extends the real `.dependency-cruiser.ts`, adds the families below, and holds each table it reads under a comment naming its proposed home in `tooling/src/floor/shared-facts/`. `CBCAKE_SET` picks families.

## Survey

- dependency-cruiser 18.9.1: rule types, the validate sources (`violates-required-rule.mjs`, `match-folder-dependency-rule.mjs`, `match-module-rule*.mjs`, `matchers.mjs`) and the docs (rules-reference, options-reference, cli, faq) read in full.
- Real config read in full except the middle of the large data tables. Shared facts read: `domain-tiers.ts`, `inference-tiers.ts`, `module-shapes.ts`, `placement.ts`, `package-doors.ts`, `package-names.ts`, `import-specifier.ts`, `source-globs.ts`, `tooling/src/floor/testing/test-kinds.ts`.
- Law and plan: Core-0, `docs/law/client-architecture-lockdown.md`, `docs/law/UI-Architecture-and-Layout.md`, Spine-Testing §1-3 and the CT sections, plan 23 `design.md` and `tasks.md`, D367.
- Evidence on main: the layering audit, the sf1-sf5 scouts, the three ESLint scouts, the board items listed in section E.
- ESLint: every `no-restricted-imports` block in `eslint.config.ts`, every restriction table whose selector keys on an import or export source (`rg` over `tooling/src/eslint/*-policy.ts`), `ambient.ts`, `owned-table.ts`, `type-forward.ts`, `port-ownership/foreign-types.ts`, `test-labels.ts`.
- Graph analysis in Python over the JSON output (edges, runtime split, folder SCCs). codegraph and ast-grep not run: no product edits, and depcruise's own graph is the evidence.

## A. The cake, level by level

Each table lists bands lowest first. A band imports only bands below it. Peers marked "independent" import no other peer. "Door" is how a caller outside the level enters.

### Repo layers

| Band | Members | Door |
| - | - | - |
| 1 | `packages/` | each package's `package.json` exports |
| 2 | `tooling/` | `tooling/src/*/index.ts` per area (`tooling-cli-via-index`) |
| 3 | `tests/support/` (testkit modules) | `@orb/testkit/*` exports |
| 4 | `tests/` other trees, `scripts/`, `playwright/` | none |

A testkit self-test is a test file and sits in band 4. Measured: zero upward edges.

### Package cake (Core-0 §2, `CAKE` in the real config)

| Package | May import |
| - | - |
| `kit`, `plugin-sdk` | none |
| `contracts` | kit |
| `db`, `inference` | contracts, kit |
| `default-content`, `ui` | kit |
| `plugin-toolchain` | contracts (needs owner ruling: Core-0 says none) |
| `showcase-plugins` | contracts, kit |
| `workbench` | contracts, kit, plugin-toolchain |
| `server` | contracts, db, default-content, inference, kit, showcase-plugins, workbench (needs owner ruling on plugin-sdk) |
| `client` | contracts, kit, ui; server by the router type bridge only |

Measured edge matrix: no package edge outside the table.

### Server layers (Core-0 §3, D367)

| Band | Layer |
| - | - |
| 1 | `primitives` |
| 2 | `foundation` |
| 3 | `infra` |
| 4 | `ports` |
| 5 | `domain` |
| 6 | `transport` |
| 7 | `entry` |
| 8 | `index.ts` (the AppRouter type bridge) |

Measured: every edge points down; only `domain` and `entry` import `ports`. Door per layer: the layer's module doors.

### Server entry (proposed, needs owner ruling)

| Band | Members |
| - | - |
| 1 | `auth`, `node-flags.ts`, `rate-limit-gate.ts`, `check-media.ts` |
| 2 | `contract` |
| 3 | `import` |
| 4 | `http` |
| 5 | `app.ts` |
| 6 | `boot` |
| 7 | `compose` |
| 8 | `lifecycle.ts`, `reset-owner-password.ts` |
| 9 | `index.ts` |

Measured at zero. Drivers and registrars (`transport/`, `entry/{http,boot,auth,contract,import}/`, `app.ts`) never import `compose/`: zero.

### Domain template (Core-0 §4, 5174, 5166)

| Band | Slot | May import in its own domain |
| - | - | - |
| 1 | `codec/`, `contract/` | `contract/`, `codec/` only, by any edge |
| 2 | `substrate/` | band 1 and itself at run time |
| 3 | `persistence/` | bands 1-2 and itself at run time |
| 4 | named subsystems and root singletons (`constants.ts`, `guard.ts`) | anything below, never `verbs/` or a composition file at run time |
| 5 | `verbs/` | anything below |
| 6 | `service.ts`, `context.ts`, `workload-contributions.ts`, `teaching-contribution.ts` | anything below |
| 7 | `index.ts` | `service.ts` and `contract/` |

Across domains the tier table `DOMAIN_TIERS` rules, through `ports/`. Domain folders never import each other directly, so folder instability between domains carries no signal.

### Inference (`INFERENCE_TIERS`, plus a backends table)

Areas: the existing `INFERENCE_TIERS` rows. Backends, lowest first: `http`, `wire`, `language-model`, the wires (`agent-sdk`, `anthropic-messages`, `google`, `local-light`, `openai-compat`, independent), then `dispatch.ts`, `dispatch-copy.ts`, `providers.ts`. Measured at zero.

### Client tiers (`docs/law/client-architecture-lockdown.md`, 5172)

| Band | Members |
| - | - |
| 1 | `lib`, `owner-css` (independent) |
| 2 | `state` |
| 3 | `data`, `forms` |
| 4 | `components` |
| 5 | `features` |
| 6 | `compose` |
| 7 | `routes` |
| 8 | `dev`, `styles` (independent) |
| 9 | `main.tsx` |
| 10 | `entry.ts`, `index.ts` |

One hit: `compose/authed-app.tsx` imports `routes/app-root.tsx` (5172).

### Client feature slice (needs owner ruling)

The law names the buckets (`surfaces/`, `anchors/`, `components/`, `hooks/`, `lib/`, `index.ts`) but no order. The `lib/` bucket also holds the registered definitions, which import components. Recommendation first: land 5168's definitions bucket, then rule `lib` < `hooks` < `components` < `surfaces` < `anchors` < `definitions` < `index.ts`. Measured today with that order minus `definitions`: `lib` up 235 edges (components, hooks, surfaces, anchors), `hooks` to `components` 16, `components` to `surfaces` or `anchors` 13, `surfaces` to `anchors` 8.

### ui areas (5135)

| Band | Members |
| - | - |
| 1 | `tokens` |
| 2 | `lib` |
| 3 | `art` |
| 4 | `primitives` |
| 5 | `layout`, `charts`, `markdown`, `stream`, `content`, `code-editor`, `diff`, `fuzzy-search` (independent) |
| 6 | `fonts`, `styles` (no TS) |

Measured at zero.

### Contracts modules (5170, needs owner ruling on the feature band)

Table A, the owner's literal order:

| Band | Members |
| - | - |
| 1 | `identity`, `rpc`, `prose-slot`, `versioned-config`, `card-face`, `theme`, `tag`, `uploads`, `word-lists`, `events`, `extraction`, `assets`, `session`, `diagnostics`, `tool-use` |
| 2 | `inference`, `providers`, `credentials`, `role-clients` |
| 3 | `preset` |
| 4 | `chat` |
| 5 | the feature modules: `auth-config`, `automation`, `buddy`, `character`, `databank`, `discovery`, `embeddings`, `imagery`, `notifications`, `persona`, `plugin`, `refinery`, `regex`, `roster-preset`, `rpg`, `search`, `world-info` |
| 6 | aggregators: `settings`, `settings-catalog`, `workloads`, `prose`, `refusal`, `stream`, `portability`, `import`, `stats`, `debug`, `user-bus`, `index.ts` |

Measured upward edges: band 2 to 3-4: 6; band 3 up: 9; band 4 to 5-6: 21 (7 runtime); band 5 to 6: 12 (3 runtime); folder cycles 82. Table B (domain-ranked, entities below chat) scored no better earlier in this lane. Recommendation first: keep table A, and move `chat`'s reads of `rpg`, `search`, `regex`, `databank`, `world-info`, `imagery` into those modules' types or into `chat`'s own port types per 5183.

### db (5171 extended, needs owner ruling)

| Band | Members |
| - | - |
| 1 | `custom-types` (with `check-list.ts` and `foreign-key.ts` moved in from `query/`) |
| 2 | `schema`, `buddy` |
| 3 | `client/driver` |
| 4 | `query` |
| 5 | `client` (outside `driver/`) |
| 6 | `tenancy` |
| 7 | `index.ts`, `migrations` |

Measured: `schema` up 23 (all into `query/check-list` and `query/foreign-key.ts`), `query` to `client/index.ts` 4 (type-only), `client/wiring.ts` to `tenancy` 1 (type-only), folder cycles 9.

### Testkit

`iso` < `node` < `browser`. Folder cycle hits: `node/chat` and `node/factories` form a real cycle; the rest run through self-tests into `scripts/` and `tests/`.

### tooling

`tooling-internal-direction` and `tooling-shared-floor` hold the order today. Folder cycles: inside `floor` 21, `snap` 11, `doc` 2.

## B. Enforcement mechanisms

| Family | Mechanism | Reads (proposed home) | Replaces |
| - | - | - | - |
| `package-cake-<pkg>` | forbidden, one per row | `PACKAGE_CAKE` (`shared-facts/packages.ts`) | the `CAKE` and `PACKAGE_DIRECTION` rows; `PACKAGE_READS` in `tooling/src/eslint/test-labels.ts` reads it too |
| `repo-<band>-below-<next>` | forbidden per band | `REPO_LAYERS` (`shared-facts/packages.ts`) | `packages-no-tooling`, `tooling-no-testkit` |
| `server-<layer>-below-<next>` | forbidden per band, from exported `SERVER_TIERS` | `shared-facts/placement.ts` | `foundation-reaches-up-to-nothing`, `infra-below-domain`, `domain-below-drivers`, `transport-below-entry`, `server-primitives-reaches-up-to-nothing`; adds `ports` |
| `server-entry-*`, `drivers-below-composition` | forbidden per band | entry rows (`shared-facts/placement.ts`) | `server-entry-edge-below-root` |
| `domain-slot-*` | forbidden with `$1` own-domain groups | `DOMAIN_TEMPLATE` (`shared-facts/domain-template.ts`) | `domain-contract-types-only`, `domain-substrate-no-io` (own-domain half), `domain-no-reach-up-into-verbs` |
| `inference-backends-*` | forbidden per band, peers independent | backends rows (`shared-facts/inference-tiers.ts`) | `inference-http-is-seam-floor`, `inference-wire-below-backends-root`, `infra-strategy-isolation` |
| `client-*`, `client-feature-*` | forbidden per band | `shared-facts/client-tiers.ts` | `client-lib-floor`, `client-state-below-data`, `client-data-direction`, `client-features-below-routes`, `client-components-tier`, `client-lib-below-components`, `client-state-below-components` |
| `ui-*` | forbidden per band, peers independent | `shared-facts/ui-areas.ts` | `ui-lib-tokens-floor`, `ui-primitives-below-groups`, `ui-groups-independent` |
| `contracts-*`, `db-*` | forbidden per band | `shared-facts/contracts-tiers.ts`, `shared-facts/db-tiers.ts` | none today |
| `<cake>-child-placed` | forbidden: an unplaced child of the root | each cake table | `domain-tier-placement` pattern, extended |
| `folder-cycle-<area>` | `scope: "folder"`, `to.circular` | `CYCLE_AREAS` (`shared-facts/areas.ts`) | `client-data-no-folder-cycle`, `server-entry-no-folder-cycle` |
| `instability-<level>` | `scope: "folder"`, `to.moreUnstable`, warn | the same cake tables | none |
| `kit-module-shared`, `server-primitive-shared` | `module.numberOfDependentsLessThan: 2`, warn | none | none |
| `no-own-ancestor-door` | `to.ancestor` on `index.ts` | none | `inference-no-own-door` |
| `dynamic-import-named-loaders` | `to.dynamic`, `from.pathNot` from a named table | `LAZY_LOADERS` (`shared-facts/lazy-loaders.ts`), each with its reason | none |
| `npm-license-allowed` | `to.licenseNot` | `LICENSES_ALLOWED` (`shared-facts/licenses.ts`) | none |
| required rules | `required` with `$1` groups | `TEST_KIND_DEFINITIONS`, `DOMAIN_ROWS` | none |

The generator in the candidate config turns one band table into one rule per band (`<cake>-<band>-below-<next>`), one peer rule per independent band, and one placed rule. The name says which cake broke, which an `allowed` list cannot do.

### Facts about the mechanisms (verified in source)

- `required` supports `$1` groups from `module.path`, `module.pathNot`, `name` and `severity`. `to` takes `path` and `reachable` only. Any edge type satisfies it. It can be generated per row of `DOMAIN_ROWS`.
- `required` cannot say a folder has a file. "Each domain has its ports file" stays with `PORTS_FILE_RULES` and the shapes scan.
- `numberOfDependentsLessThan` counts files and takes no groups, so "read by two packages" is not expressible. The rule holds "read by two files outside its own package"; the two-package bar needs the census.
- `license` is filled once a license rule exists: MIT, Apache-2.0, ISC, CC0-1.0, BSD-3-Clause, MPL-2.0 and `SEE LICENSE IN README.md` appear.
- `detectJSDocImports`: zero new edges on the tree. The tsdoc and comment rules already ban JSDoc type tags. Recommendation: leave it off.
- Folder-scope rules accept only `path`, `pathNot`, `circular` and `moreUnstable`; a folder name has no trailing slash. The safe-regex check refuses a nested quantifier such as `(?:/[^/]+)?$`; use path arrays.

### Required rules (coordinator's question)

| Rule | Module | Must reach | Hits | Plant |
| - | - | - | - | - |
| `tests-node-run-through-testkit` | every Vitest file outside `tests/support/` (suffixes from `TEST_KIND_DEFINITIONS`) | `tests/support/node/{index,fixtures,tool-fixtures}.ts`, reachable | 0 | red |
| `tests-ct-mount-through-testkit` | `*.ct.tsx` | `tests/support/node/ct-corpus.ts` | 0 | red |
| `tests-story-mounts-through-testkit` | `tests/**/*-stories.tsx` | `tests/support/browser/` (Spine-Testing §150) | 1: `tests/client/features/app-shell/surfaces/_ramp-badge-stories.tsx` | red |
| `tests-server-int-through-composed-root` | `tests/server/**/*.int.test.ts` outside `persistence/` | `tests/support/node/composed.ts`, reachable | 0 | red |
| `domain-door-forwards-service` | `domain/<d>/index.ts` | `domain/$1/service.ts` | 0 | red |
| `domain-service-reads-contract` | `domain/<d>/service.ts` | `domain/$1/contract/` | 0 | red |
| `entry-process-reaches-composition` | `entry/{index,lifecycle,reset-owner-password}.ts` | `entry/compose/{index,process-seams}.ts`, reachable | 0 | not planted (needs an edit to a product file) |

A direct "every int test imports `composed.ts`" misses 196 files, because persistence-tier files take the node door. The reachable form is at zero. Required proves the kit is used; the existing `tests-*-front-doors-only` forbidden rules prove nothing else is. What required cannot hold: "only `service.ts` composes" is a forbidden rule (`domain-slot-below-composition`), and "every domain has a ports file" is a file-existence fact.

## C. Proof by measurement

Command, run from the worktree, same targets as `pnpm depcruise`:

```bash
pnpm exec depcruise packages tooling tests scripts playwright .claude/hooks *.config.ts *.d.ts knip.ts stylelint-browser-support.ts stylelint-rules.ts stylelint-custom-properties.ts .dependency-cruiser.ts --config reports/lanes/cbcake-candidate.dependency-cruiser.ts --output-type json --output-to /tmp/cbcake/run2.json
```

| Run | Result |
| - | - |
| baseline (real rules only, cache on) | exit 0, 11988 modules, 82248 dependencies, 0 errors, 0 warnings, 47 s, 910 MB |
| all candidate families | 793 errors, 79 warnings, 79 s, 1.1 GB |
| same config again (cache hit) | 67 s with JSON output; `--output-type metrics` on the warm cache 2.7 s, so JSON serialization dominates |
| plants (35 scratch files) | every planted rule red, listed below |
| `detectJSDocImports` on | same module and edge counts |

### Hits per rule, all families (clean tree)

| Rule | Hits | Notes |
| - | - | - |
| `package-cake-*`, `repo-*` | 0 | |
| `server-*` (with `ports`) | 0 | |
| `server-entry-*`, `drivers-below-composition` | 0 | |
| `inference-backends-*` | 0 | |
| `ui-*` | 0 | |
| `client-compose-below-routes` | 1 | `compose/authed-app.tsx` to `routes/app-root.tsx` (5172) |
| other `client-*` tiers and `client-child-placed` | 0 | |
| `client-feature-lib-below-hooks` | 235 | order unruled, see A |
| `client-feature-hooks-below-components` | 16 | |
| `client-feature-components-below-surfaces` | 13 | mostly `*-content.tsx` switchers |
| `client-feature-surfaces-below-anchors` | 8 | |
| `contracts-inference-below-preset` | 6 | `inference/cache-policy.ts`, `usage.ts`, `warnings.ts`; `providers/index.ts` twice; `role-clients/index.ts` (5169) |
| `contracts-preset-below-chat` | 9 | `preset/index.ts`, `owner-ops.ts`, `portability.ts` into `import`, `portability`, `regex`, `chat` |
| `contracts-chat-below-auth-config` | 18 | `chat` into `rpg`, `search`, `regex`, `databank`, `world-info`, `imagery`, `persona`, `character`, `settings-catalog` |
| `contracts-auth-config-below-settings` | 10 | `buddy`, `regex`, `embeddings`, `world-info`, `character`, `persona` into aggregators |
| `db-schema-below-client-driver` | 23 | schema into `query/check-list`, `query/foreign-key.ts` (5171) |
| `db-query-below-client-driver` | 4 | type-only into `client/index.ts`: `asset-kinds`, `chat-visibility`, `fetch-owned`, `insert-json` |
| `db-client-driver-below-tenancy` | 1 | `client/wiring.ts` type forward of `tenancy` (the band label reads `client-driver` for the `client` band) |
| `domain-slot-contract-states-types` | 4 | `buddy/contract/fork.ts`; `chat/contract/bound-backfill.ts` twice; `chat/contract/publication.ts` (5174) |
| `domain-slot-substrate-below-persistence` | 4 | into root `constants.ts` in preset and settings |
| `domain-slot-persistence-below-subsystems` | 3 | into root `constants.ts` |
| `domain-slot-subsystems-below-verbs` | 9 | |
| `domain-slot-below-composition` | 19 | chat verbs into `context.ts`, import files into `service.ts`, rpg tools into `context.ts` (5174) |
| `folder-cycle-kit`, `-inference`, `-ui`, `-server-*` except domain, `-workbench`, `-plugin-toolchain`, `-default-content` | 0 | |
| `folder-cycle-client-tiers` | 2 | compose and routes (5172) |
| `folder-cycle-client-features` | 205 | bucket cycles inside slices (5168) |
| `folder-cycle-contracts` | 82 | (5170) |
| `folder-cycle-server-domain` | 37 | chat `memory` with `contract`, `substrate`, `persistence`; buddy `contract` with `substrate` |
| `folder-cycle-db` | 9 | (5171) |
| `folder-cycle-tooling` | 34 | inside `floor`, `snap`, `doc` |
| `folder-cycle-testkit` | 6 | `node/chat` with `node/factories`; the rest through self-tests |
| `instability-server-layers`, `-server-domains` | 0 | |
| `instability-client-tiers` | 1 | `routes` to `compose` (the 5172 cycle) |
| `instability-inference-areas` | 2 | `plan` to `capability`, `roles` to `resolve` |
| `instability-kit-modules` | 3 | `macro` to `cel`, `macro` to `persona`, `persona` to `injection` |
| `instability-ui-areas` | 1 | `layout` to `lib` |
| `instability-contracts-modules` | 63 | noise until 5170 |
| `kit-module-shared` | 4 | `binding`, `dead-css`, `replay-buffer`, `speaker-address` |
| `server-primitive-shared` | 3 | `debug`, `reasoning`, `stream` |
| `no-own-ancestor-door` | 1 | `client/src/forms/editor/bound-fields/textarea-field.tsx` to `forms/index.ts` |
| `dynamic-import-named-loaders` | 0 | every loader named with its reason |
| `npm-license-allowed` | 16 | all `@anthropic-ai/claude-agent-sdk` (`SEE LICENSE IN README.md`) |
| required rules | 1 | the ramp-badge story |

### Planted edges

Each scratch file was written, cruised, then deleted by its exact path. Every rule below went red on its plant: `package-cake-kit`, `repo-tooling-below-tests-support`, `server-infra-below-ports`, `server-entry-http-below-app`, `drivers-below-composition`, all five `domain-slot-*`, `inference-backends-http-below-wire`, `inference-backends-agent-sdk-peers-independent`, `client-lib-below-state`, `client-child-placed`, `client-feature-hooks-below-components`, `ui-tokens-below-lib`, `ui-layout-peers-independent`, `contracts-identity-below-inference`, `db-custom-types-below-schema`, `folder-cycle-kit`, `instability-kit-modules`, `kit-module-shared`, `server-primitive-shared`, `no-own-ancestor-door`, `dynamic-import-named-loaders`, `only-doors-forward`, the six planted required rules, and the section F rules. `npm-license-allowed` was not planted; its live hits show it red.

### Instability at the gated levels (folder `I`, from the metrics run)

| Level | Folders, most stable first |
| - | - |
| server layers | ports 0.21, primitives 0.23, foundation 0.31, infra 0.59, domain 0.87, transport 0.87, entry 0.91 |
| inference areas | contract 0.15, identity 0.25, plan 0.62, route 0.65, capability 0.67, backends 0.84, catalog 0.85, roles 0.90, resolve 0.93 |
| ui areas | tokens 0.00, layout 0.04, lib 0.08, primitives 0.14, diff 0.36, art 0.38, content 0.43, fuzzy-search 0.50, code-editor 0.52, charts 0.57, markdown 0.72, stream 0.73 |
| client tiers | owner-css 0.08, lib 0.13, state 0.20, data 0.29, styles 0.33, forms 0.38, components 0.53, routes 0.79, features 0.88, compose 0.89, dev 0.95 |
| db | client 0.05, query 0.16, custom-types 0.17, buddy 0.29, tenancy 0.40, schema 0.93 |
| backends | http 0.43, wire 0.59, language-model 0.67, agent-sdk 0.85, local-light 0.92, anthropic-messages 0.94, openai-compat 0.95, google 0.97 |
| server entry | auth 0.42, contract 0.59, boot 0.82, import 0.90, compose 0.93, http 0.96 |

The server entry and db rows show why instability stays a warning: a driver leaf (`http`) has the highest `I` and sits below `compose`, and `schema` sits low with a high `I`. Gate it only where it is at zero and the band order agrees: server layers and server domains.

### Dry run: on at zero now, and what the rest needs

On at zero now: `package-cake-*`, `repo-*`, `server-*` with `ports` (5486), `server-entry-*`, `drivers-below-composition`, `inference-backends-*`, `ui-*` with `ui-child-placed` (5135), the `client-*` tiers except compose-below-routes, `folder-cycle-` kit, inference, ui, server primitives, foundation, infra, ports, transport, entry, server layers, workbench, plugin-toolchain, default-content (5165), `instability-server-layers` and `-server-domains`, `dynamic-import-named-loaders`, and the required rules except the story rule.

Needs fixes first:

| Rule | Owner item |
| - | - |
| `client-compose-below-routes`, `folder-cycle-client-tiers` | 5172 |
| `client-feature-*`, `folder-cycle-client-features` | 5168 plus the owner ruling on bucket order |
| `contracts-*`, `folder-cycle-contracts` | 5169, 5170, 5183 |
| `db-*`, `folder-cycle-db` | 5171 |
| `domain-slot-*` | 5174, 5166 |
| `folder-cycle-server-domain` | 5166 (chat memory), 5174 |
| `folder-cycle-tooling`, `folder-cycle-testkit` | new item (draft below) |
| `no-own-ancestor-door` | 5132 |
| `kit-module-shared`, `server-primitive-shared` | 5493 |
| `npm-license-allowed` | owner ruling |
| `tests-story-mounts-through-testkit` | new item (draft below) |
| `instability-*` other levels | each level's cake item; warn only |

## F. ESLint import rules against the cake

Class (a): a bare edge; dependency-cruiser should own it and the ESLint row goes. Class (b): needs names or types inside the file; ESLint keeps it, and the named depcruise rule holds the coarser edge. Class (c): reveals a boundary the cake lacks.

| ESLint rule or row | Class | Depcruise rule | Hits | Note |
| - | - | - | - | - |
| D333 block on `tooling/src/eslint/**` and `eslint.config.ts` (no import of `brand-flow`, `brand-names`, `css-names`, `unwired`) | a | `lint-modules-no-analysis-tool` | 0 | plant red |
| `SERVER_IMPORT_HOMES` row `secure-headers` (no `importNames`) | a | `secure-headers-one-home` | 0 | plant red |
| `orb/sheet-via-composite` (whole `@orb/ui/drawer` import) | a | `sheet-via-composite` | 0 | same shape as depcruise `confirm-uses-composite` already |
| `orb/config-host-no-feature-import` | a | `config-host-no-feature-import`, scoped to all of `features/config/` | 0 | ESLint mounts it on one file; `client-features-no-cross` admits type edges |
| `orb/turn-identity-principal`, its source selector (chat engine reads nothing from a `verbs/` path) | a for that selector; b for the `Principal` name selectors | `chat-engine-no-verbs` | 0 | `domain-no-reach-up-into-verbs` covers part |
| `orb/ui-variants-barrel-private` | a | `ui-barrel-variants-private` (`dependencyTypes: ["export"]`) | 1 | `packages/ui/src/primitives/badge/index.ts` exports `STATUS_PILL_VARIANT` from `./variants.ts`, read by `client/src/components/status-chip.tsx`, `word-effect-badge.tsx` and `features/refinery/components/refinery-chip.tsx`. The ESLint selector ends `variants$`, so a `./variants.ts` specifier never matches: the rule is dead. |
| `orb/no-raw-egress`, package half (`undici`, `node-fetch`, `cross-fetch`) | a for the package half; b for the `fetch` name half | `raw-egress-package-one-home`, adding `axios`, `got`, `ky` | 0 | (c) the scout's missing packages |
| `orb/no-raw-http-client` (`request`, `get`, `connect` names) | b | extend `domain-no-host-io`'s module list to `packages/inference/src/` and `packages/workbench/src/` | 1 with the infra-wide draft (`infra/acme/http-01.ts`, a server and lawful) | (c) `net`, `tls`, `dgram` are not refused outside the server domain |
| `orb/no-type-forward` | b (needs "imported as a type") | `only-doors-forward` (any re-export outside a door), warn | 2 | both in `db/src/client/wiring.ts`, which is a package exports subpath. The door set must read `package-doors.ts`, not `index.ts`; then it is at zero |
| `SERVER_IMPORT_HOMES` `settings-table`, `png-card-chunk`, `visibility-mint`; `CHAT_ART_GATE_RESTRICTION`; `TURN_VERDICT_RESTRICTION`; `OWNED_TABLE_RESTRICTIONS`, `TABLE_IMPORT_RESTRICTIONS`; `INFRA_AUTH_RESTRICTIONS` | b | `infra-no-db`, `drivers-through-domain`, `domain-no-cross-feature`, the query-wiring rules | n/a | the `@orb/db` door exports many names (D335) |
| `registry-assembly-at-door-only`, `bound-field-via-hook`, `chat-stream-writes-in-bus-only`, `selection-store-via-factory` | b | `client-compose-door-only` holds the module edge | n/a | name-keyed |
| `VITEST_TEST_IMPORT`, `PLAYWRIGHT_TEST_IMPORT`, `TEST_SERVICE_ASSEMBLY_PATTERN` | b | `tests-node-run-through-testkit`, `tests-ct-mount-through-testkit` (required) and `tests-*-front-doors-only` | 0 | required proves the kit is reached |
| `INFINITE_QUERY_IMPORT`, `SUSPENSE_*`, `REGEX_EXECUTOR_IMPORT`, react, zustand, tanstack-form, dialog-part rows in `ui-feature-policy.ts`, `EventEmitter`, `crypto` names | b | `display-scripts-off-main-thread` for the regex row; none for library names | n/a | |
| `orb/session-channel-boundary` | not import-shaped | none | n/a | judges global constructors |
| `port-ownership/foreign-types` | b now | becomes a plain `contracts-wire-only` rule once 5183 empties contracts: `from ^packages/contracts/` to `^packages/(?!contracts/|kit/)` and npm except an allowed wire list | n/a | |
| `MODULE_LOADER_SYNTAX` (computed `import()`, `getBuiltinModule`) | b | `dynamic-import-named-loaders` holds the literal half | 0 | |

Hand copies of layout facts the cake tables will own:

- `PACKAGE_READS` in `tooling/src/eslint/test-labels.ts` restates the package graph and already disagrees with `CAKE`: `server` lacks `default-content`, `showcase-plugins` and `workbench`, and `db`, `workbench` and the plugin packages have no row. It should read `PACKAGE_CAKE`.
- `SERVER_SOURCE_ROOT`, `CLIENT_SRC` and the ui and client roots in four spellings (scout C) should read `source-globs.ts`.
- The `homes(...)` paths in `eslint.config.ts` for egress, TLS, env readers and the sheet composite are layout facts that rules in both checkers read.
- `MODULE_DOORS` and `PACKAGE_ROOT_DOORS` (`moduleDoorGlobs`, `packageRootDoors`) should read `package-doors.ts`, so `no-type-forward` and `only-doors-forward` agree on what a door is.

## Owner rulings needed (recommendation first)

1. Contracts order: keep table A (the literal order), and move `chat`'s reads of feature modules into those modules or into ports. Alternative: table B, entities below chat.
2. db order: move `check-list.ts` and `foreign-key.ts` from `query/` into `custom-types/`, then rule the db table above.
3. Domain root `constants.ts`: move each into `contract/`, so substrate and persistence read it legally. Alternative: rank root singletons as a floor slot.
4. Client feature buckets: land 5168's `definitions/` bucket, then order `lib` < `hooks` < `components` < `surfaces` < `anchors` < `definitions` < `index.ts`.
5. `plugin-toolchain` to `contracts`: amend Core-0 to say contracts (D266 allows it).
6. `server` declares `@orb/plugin-sdk` in `package.json` but imports none: drop the declaration.
7. 5493's "readers in two packages": accept "two files outside the package" for the rule, and keep the two-package bar in the census.
8. `@anthropic-ai/claude-agent-sdk` license: allow it by package name in `LICENSES_ALLOWED`, with the reason.
9. Server entry order as drawn in A.

## D. Work order (plan 23)

Each step lands its rule on at zero in the same commit. No code moves twice.

1. Now, independent of the plan steps (5489, 5486): move `SERVER_TIERS`, `PACKAGE_CAKE`, `REPO_LAYERS`, the entry rows, the backends rows and `UI_AREAS` into shared facts; generate the server, entry, backends, ui, package and repo families; delete the hand rows they replace; turn on the zero folder-cycle areas, the scoped instability rules, `dynamic-import-named-loaders` and the zero required rules. Point `PACKAGE_READS` and the ESLint door globs at the same facts.
2. Section F moves (draft item): add the section F class (a) rules, delete the ESLint rows, fix the badge barrel.
3. Plan step 2 (ownership) changes no rule.
4. Plan steps 3-4 (5183, 5174, 5166): fix the domain-slot sites per domain as each domain is touched, then turn on `domain-slot-*` and `folder-cycle-server-domain`.
5. Plan step 5 (5184): `DOMAIN_TIERS` rules go to error tier by tier.
6. Plan step 6 (5190): chat split; the chat sites of `domain-slot-*` land here.
7. Plan step 7 (5169, 5163, 5170): contracts table A and `folder-cycle-contracts`. 5171 (db) and 5172 (client) fit any gap; 5168 waits on ruling 4.
8. Plan step 8 (5191).

## E. Draft board items

```json
[
  {
    "extends": 5489,
    "add_to_what": "Proposed tables, lowest first, each generating one rule per band: `PACKAGE_CAKE` and `REPO_LAYERS` (`shared-facts/packages.ts`), exported `SERVER_TIERS` with entry rows (`shared-facts/placement.ts`), backends rows beside `INFERENCE_TIERS`, `UI_AREAS`, client tiers, contracts tiers, db tiers, `DOMAIN_TEMPLATE`, `CYCLE_AREAS`, `LAZY_LOADERS`, `LICENSES_ALLOWED`. `PACKAGE_READS` in `tooling/src/eslint/test-labels.ts` and `moduleDoorGlobs` in `eslint.config.ts` read the same facts. The generator and every table are drafted in `reports/lanes/cbcake-candidate.dependency-cruiser.ts`.",
    "add_to_done": "`PACKAGE_READS` and the ESLint door globs import shared facts, and no rule in `.dependency-cruiser.ts` spells a tier or package list."
  },
  {
    "extends": 5486,
    "add_to_what": "Generate the server layer rules from `SERVER_TIERS`, which adds `ports` between `infra` and `domain`. They are at zero today and replace `foundation-reaches-up-to-nothing`, `infra-below-domain`, `domain-below-drivers`, `transport-below-entry` and `server-primitives-reaches-up-to-nothing`. Add the server entry rows and `drivers-below-composition`, also at zero.",
    "add_to_done": "A planted `infra` import of a `ports/` file is refused by a rule generated from `SERVER_TIERS`."
  },
  {
    "extends": 5165,
    "add_to_what": "At zero now: kit, inference, ui, workbench, plugin-toolchain, default-content and each server layer. Not at zero: client tiers (5172), client features (5168), contracts (5170), db (5171), server domain (5166, 5174), tooling and testkit (new item).",
    "add_to_done": "The folder-cycle rules read `CYCLE_AREAS` from shared facts."
  },
  {
    "extends": 5493,
    "add_to_what": "Measured shapes: folder `moreUnstable` is at zero for server layers and server domains only, so gate those and keep the rest as warnings. `numberOfDependentsLessThan` counts files and takes no groups, so the rule holds two readers outside the package and the census holds two packages. `ancestor` replaces `inference-no-own-door`; its one site is `packages/client/src/forms/editor/bound-fields/textarea-field.tsx`. `dynamic` is at zero with `LAZY_LOADERS` naming each loader and its reason. `license` is filled once a license rule exists; the agent SDK is the one miss. `detectJSDocImports` adds no edge and stays off.",
    "add_to_done": "The kit and server primitive modules with one reader are wired, folded or ruled, and the license rule names the agent SDK with its reason."
  },
  {
    "extends": 5174,
    "add_to_what": "Rule shapes measured: `domain-slot-contract-states-types`, `domain-slot-below-composition`, `domain-slot-substrate-below-persistence`, `domain-slot-persistence-below-subsystems`, `domain-slot-subsystems-below-verbs`, generated with `$1` own-domain groups from a `DOMAIN_TEMPLATE` table. Required rules `domain-door-forwards-service` and `domain-service-reads-contract` are at zero now. The substrate and persistence sites all read a domain root `constants.ts`; moving it into `contract/` clears them.",
    "add_to_done": "Every `domain-slot-*` rule is on at zero, and both required rules are in `.dependency-cruiser.ts`."
  },
  {
    "extends": 5168,
    "add_to_what": "The slice buckets have no ruled order, and `lib/` holds definitions that import components. Proposed order after the `definitions/` bucket lands: `lib`, `hooks`, `components`, `surfaces`, `anchors`, `definitions`, `index.ts`, generated from a client feature table.",
    "add_to_done": "The bucket rules generated from the table are on at zero."
  },
  {
    "title": "dependency-cruiser holds the bare import edges that ESLint rows restate, and the ESLint rows go",
    "kind": "tooling",
    "scores": "3,2,2,1,2",
    "plan": "package-and-domain-layering",
    "what": "Move the ESLint rows that refuse a bare import edge into dependency-cruiser and delete the rows: the D333 analysis-tool block on `tooling/src/eslint/`, the `secure-headers` row of `SERVER_IMPORT_HOMES`, `orb/sheet-via-composite`, `orb/config-host-no-feature-import`, the verbs source selector of `orb/turn-identity-principal`, `orb/ui-variants-barrel-private`, and the package half of `orb/no-raw-egress` with `axios`, `got` and `ky` added. Extend `domain-no-host-io`'s module list to `packages/inference/src/` and `packages/workbench/src/`. `orb/ui-variants-barrel-private` never fires because its selector misses the `.ts` suffix; `packages/ui/src/primitives/badge/index.ts` re-exports `STATUS_PILL_VARIANT` and three client files read it. The rules and their measurements are in `reports/lanes/cbcake-dependency-cake.md` section F.",
    "why": "One checker owns each edge, and the depcruise form sees every specifier spelling and type edge that a selector misses.",
    "done": "Each listed rule is in `.dependency-cruiser.ts`, on at zero, and refuses a planted edge; each listed ESLint row is gone; no client file reads a ui variants module."
  },
  {
    "title": "Tooling and the testkit have no folder import cycle",
    "kind": "tooling",
    "scores": "2,1,2,1,1",
    "plan": "package-and-domain-layering",
    "what": "Folder cycles exist inside `tooling/src/floor`, `tooling/src/snap` and `tooling/src/doc`, and between `tests/support/node/chat` and `tests/support/node/factories`. Testkit self-tests under `tests/support/` also import `scripts/` and test trees, which closes folder cycles through the testkit. Break each cycle, then turn on `folder-cycle-tooling` and `folder-cycle-testkit`.",
    "why": "A folder cycle names no owner for the shared half, and the testkit must sit below the trees that use it.",
    "done": "Both folder-cycle rules are on at zero and refuse a planted cycle."
  },
  {
    "title": "Every test file reaches the testkit door its kind requires",
    "kind": "tooling",
    "scores": "2,1,1,1,1",
    "plan": "package-and-domain-layering",
    "what": "Add the `required` rules `tests-node-run-through-testkit` (suffixes from `TEST_KIND_DEFINITIONS`), `tests-ct-mount-through-testkit`, `tests-server-int-through-composed-root` (reachable, outside `persistence/`) and `tests-story-mounts-through-testkit` (Spine-Testing §150). The story rule has one site: `tests/client/features/app-shell/surfaces/_ramp-badge-stories.tsx` mounts no testkit provider. These pair with the `tests-*-front-doors-only` forbidden rules.",
    "why": "The forbidden rules prove a test reaches nothing else; a required rule proves it reaches the kit.",
    "done": "The required rules are in `.dependency-cruiser.ts`, on at zero, and refuse a planted test file with no kit import."
  }
]
```

## Commands and results

| Command | Result |
| - | - |
| baseline cruise (cache on, real rules) | exit 0, 0 violations |
| all-families cruise, `/tmp/cbcake/run2.json` | 793 errors, 79 warnings, as tabled |
| planted cruise, `/tmp/cbcake/runplant.json` and `runplant2.json` | each planted rule red |
| `--output-type metrics`, `/tmp/cbcake/metrics.txt` | instability table above |
| `CBCAKE_JSDOC=1`, `/tmp/cbcake/runjsdoc.json` | no new edge |
| `CBCAKE_SET=required` after the two required fixes, `/tmp/cbcake/runreq.json` | exit 0; one error, `tests-story-mounts-through-testkit` on the ramp-badge story; every other required rule at zero |
| `pnpm doc show` on the extended items | exit 0 |
