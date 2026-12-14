---
kind: law
status: active
updated: 2026-10-16
---

# Orbweaver — structure and placement

> **Status: authoritative.** The canonical structure for Orbweaver. Read this before creating any file.

**North star:** you can figure out where anything lives, and what may import what, **from the file tree
alone** — you *derive* the layout instead of *remembering* it. The structure is self-documenting and the
boundaries are physics, not policy.

---

## 1. The four locked principles

1. **Boundaries are physics (workspaces), not lint.** The app is split into pnpm workspace packages;
   a package cannot import what isn't in its declared deps — the layer cake is enforced by the module
   resolver, the earliest possible tier. dependency-cruiser is a *backstop*, not the primary boundary.
2. **`#` intra-package, packages cross-package, zero `paths` aliases.** Native Node subpath imports
   (`#domain`, `#primitives`, …) inside a package; workspace package names across packages. **No tsconfig
   `paths`** anywhere (that was neo-tavern's `@/` shadcn tax). One resolution model, all native.
   An aliased import enters another module only through its front door, `#<module>`. `#src/<path>` names a file in the
   importer's own module and never crosses into another one. A file directly under a grouping directory is its
   own module, and `#src/<file>` is its front door. Inside a package's `src`, a parent-relative import climbs at most one
   directory, and it obeys the same door: it enters another module only through its `index.ts`, so one edge has one
   verdict whatever its spelling. Inference enforces this (`docs/law/inference-model-facts-detail.md`, "The package
   layout and the gates it must satisfy"); the other packages are tracked in `docs/work/5132-every-package-s-relative-imports-enter-sibling-modules.md`. A target outside `src` is outside this rule. Dep-cruiser `package-parent-climb` refuses a deeper
   climb, and `package-subpath-crossing` refuses a subpath import into another module's internals.
   A consumer imports a type from its home. Only a door forwards a type. A door is a module's `index.ts` or a file
   the package's `exports` map names. A file directly under `src` or under a grouping directory is also a door. A door below a package root never
   forwards another workspace package's type. A server domain's `contract/` is therefore no door for an `@orb/contracts`
   type, and its consumers import that type from `@orb/contracts`. D327 keeps the foundation env policy modules'
   reexports of their contract module. `orb/no-type-forward` refuses a forward outside these doors.
3. **Name by role; no `_` junk drawers.** Folders are named for what they are (`foundation`, `infra`,
   `primitives`, `contract`, `query`, `http`). Only the `@orb/kit` package is called `kit`; a package-local
   helper folder is named by its role. There is **no `_shared` services drawer** — cross-feature *services*
   are their own feature; cross-feature *primitives* are `@orb/kit`.
4. **Tests are one central tree mirroring `src` 1:1.** Not colocated. The test path is a mechanical
   prefix-swap of the src path; kind is a filename suffix. More work, but agent-enforceable and the
   src tree stays clean.

Put each boundary at the earliest available check:

| Tier | Mechanism | Fires | Agent-proof |
| - | - | - | - |
| 1 Resolve-time | package deps (undeclared import won't resolve) | as written | **yes — physics** |
| 2 Compile-time | types: branded types, exhaustive unions, `satisfies never` | `tsc` | strong |
| 3 Lint-time | retained native lint and dependency-cruiser rules | CI and focused lint | guidance |
| 4 Test-time | product and testkit tests | test runner | behavior |

The cake → tier 1 (packages). Invariants → tier 2 (types). dependency-cruiser → tier 3 backstop only.

---

## 2. Packages — the tier-1 cake

```
packages/
  kit/               @orb/kit               pure primitives + engines; isomorphic (browser-safe); no node:*/domain/I/O — isomorphic npm deps (zod, luxon…) OK
  contracts/         @orb/contracts         cross-boundary types + zod schemas (the wire)  → deps: kit
  db/                @orb/db                drizzle schema + node:sqlite + migrations      → deps: kit, contracts
  server/            @orb/server            business logic                                 → deps: kit, contracts, db, inference, default-content, showcase-plugins, workbench
  inference/         @orb/inference         wires, providers, tasks and resolution         → deps: kit, contracts
  default-content/   @orb/default-content   shipped default content                        → deps: kit
  showcase-plugins/  @orb/showcase-plugins  the shipped example plugins                    → deps: contracts (kit allowed, D160); plugin-sdk(devDep — author types)
  plugin-sdk/        @orb/plugin-sdk        plugin author declaration files                → deps: none
  plugin-toolchain/  @orb/plugin-toolchain  author-time plugin build                       → deps: contracts (D266); TypeScript is its runtime dependency
  workbench/         @orb/workbench         the buddy's sandboxed build runtime (server-only) → deps: kit, contracts, plugin-toolchain
  ui/                @orb/ui                sealed domain-agnostic primitives (D54)        → deps: kit; react/react-dom are PEERS; the primitive libs (Base UI, cmdk, ECharts…) sealed inside
  client/            @orb/client            UI                                             → deps: kit, contracts, ui, server(devDep — type-only)
```

**What each package is for.** Place code by the job below, not by convenience. A package that holds code outside its job couples every consumer to that code.

| Package | Job | Never holds |
| - | - | - |
| `kit` | Pure, isomorphic primitives and engines that two or more packages run identically (the macro and regex engines, ids, tokens). | Domain words, I/O, `node:*`. |
| `contracts` | The wire: shapes, zod schemas and their wire meaning that two packages read. | An engine, resolver, renderer or model prompt text that one package runs. |
| `db` | Drizzle schema, migrations and the `node:sqlite` handle. | Business rules. |
| `inference` | Model wires, providers, capability facts, routes and model calls. | Product data, persistence, user-facing copy. |
| `server` | Business logic in domains, tiers as directories (§3). | Browser code. |
| `ui` | Sealed, domain-agnostic primitives (D54). | Contracts or domain types. |
| `client` | The product UI, composed from `ui`. | Raw primitive libraries, server runtime code. |
| `default-content`, `showcase-plugins` | Shipped content and example plugins. | Product logic. |
| `plugin-sdk`, `plugin-toolchain`, `workbench` | Plugin author types, the author-time build, and the buddy's sandboxed build runtime. | Product logic. |

The line for `contracts` is drawn by consumer, not by form: a shape stays only when two different packages read it, and a function stays only when two or more packages must compute it identically. Two server domains are one package, so a type only they share lives in the server `ports/` tier (§3, D367). The census that holds the line is not yet built (`docs/work/5176-a-census-holds-the-contracts-line-a-function.md`).

**Inside `contracts`, modules form an ordered cake** (owner ruling). Lowest first:

1. The primitives: `identity`, `rpc`, `prose-slot`, `versioned-config`, `card-face`, `theme`, `tag`, `uploads`, `word-lists`, `events`, `extraction`, `assets`, `session`, `diagnostics`, `tool-use`.
2. `inference`, `providers`, `credentials`, `role-clients`.
3. `preset`.
4. `chat`.
5. The feature modules, such as `character`, `persona`, `rpg`, `search`, `regex`, `world-info`.
6. The aggregators: `settings`, `settings-catalog`, `workloads`, `prose`, `refusal`, `stream`, `portability`, `import`, `stats`, `debug`, `user-bus`, `index.ts`.

Every import points down. `chat` reads no feature module: a type both need lives in the feature module, or in `chat`'s own port types. Not yet built: `docs/work/5170-contracts-modules-form-an-ordered-cake-identity-inference.md`.

**Inside `db`, the order is** `custom-types`, then `schema`, then the `client/driver` handle, then `query`, then the rest of `client`, then `tenancy`, then `index.ts` and `migrations`. A schema file reads only `custom-types`. Not yet built: `docs/work/5171-db-schema-imports-no-query-helper.md`.

**The published plugin surface is read outside the tree.** Plugin authors compile and call against the `plugin-sdk` declarations, `packages/contracts/src/plugin/`, and the host functions its guest-call tables name. A member of that surface is live with no in-tree reader, and no check or cleanup treats it as unused. Not yet built: `docs/work/5501-the-published-plugin-surface-is-one-shared-fact.md`.

**Every level holds its order with no folder cycle.** Each order above and in §3 and §4 has one table in `tooling/src/floor/shared-facts/`, and dependency-cruiser generates its rules from that table. A move lands with the rule that holds it, on at zero. Not yet built: `docs/work/5489-package-tier-and-module-layout-facts-live-in.md`, `docs/work/5165-folder-import-cycles-fail-dependency-cruiser-in-each.md`.

`workspace:*` makes cross-package refs explicit; a package importing an undeclared package fails to
resolve. (Package scope name **DECIDED: `@orb/*`** — scoped, native via pnpm, no alias tooling.
The shadcn `@/` path-alias is NOT carried over.)

**`ui` is the sealed frontend leaf** (`kit ← ui ← client`): only `@orb/kit` among workspace deps, never
`contracts`/domain types; `client` reaches every primitive lib THROUGH it — client's `package.json` lacks
the raw libs, so an app→raw-primitive import fails to resolve (physics). Full UI law:
`UI-Primitives-and-Reuse.md` + `UI-Architecture-and-Layout.md`.

**Every importable module is a DIRECTORY with `index.ts`** (front-door = folder; internal files stay flat
and are imported by a one-level relative path or by `#src/<path>`). Each package's `exports` map lists its
public doors by hand (D318): a door is a module another package uses, and a test-only seam is a declared testing
door. The `imports` map keeps `{ "#*": "./src/*/index.ts", "#src/*": "./src/*" }` for the package's own use. An
import of an undeclared path fails to resolve, and knip reports a declared export no production package uses.
Consumers never see the `index.ts` (`@orb/kit/ids`, not `@orb/kit/ids/index`). This avoids the flat-vs-dir
special-casing that rots: Node's `exports` has **no directory-index and no file-existence fallback** (an
array target resolves to the first *syntactically valid* entry, not the first existing file), so a mixed
flat/dir layout would force per-package exception lists. Uniform folders = one rule, zero maintenance
(D15).

**`kit` holds the pure ENGINES (not just tiny utils):** the **macro engine** (`kit/macro` — AST/parse +
resolve a template against a `MacroContext`) and the **regex engine** (`kit/regex` — compile + apply +
the macro-substitute hook; depends on `kit/macro`; the `node:vm` ReDoS watchdog is node-only, so it lives
in `@orb/server/primitives/regex` and is INJECTED — D53). They are pure,
zero-dep, cross-boundary transform engines with **multiple consumers — server assembly AND client
render AND each other** — so they must NOT live in `chat`. Critical distinction, **engine vs data**:
the engine is `kit`; the *data* it runs on comes from domains — the `MacroContext` *values*
(`{{char}}`/`{{user}}`/`{{memory}}`/`{{group}}`, assembled per-turn by chat/connection/memory) and the
regex *script library* (the world-info-style scoped store of user scripts, its own feature). One engine,
two call sites (server assemble + client render) → guaranteed-identical behavior. The
name-leak/speaker-label handling (`stripSelfSpeakerLabel`, `parseSpeakerSpans`) is also `kit` — it runs
at both persist and render. `chat` is a *consumer* of these engines, never their home.

TS project references serve the editor only: the root `tsconfig.json` is a solution file (`files: []`) whose
`references` list every world, so the language server places each file in its real program. No world is
`composite` and nothing runs `tsc -b`: a build graph requires emit (`composite` ⇒ `declaration`), which fights
our no-emit model (node runs the `.ts` SOURCE directly — tsc is the type ORACLE and nothing emits).
`scripts/typecheck.ts` checks each world as its own program, and our `exports`→`.ts` map gives
cross-package go-to-def + boundary enforcement. **Revisit triggers** (only then): we start publishing a package to npm, or
per-package `tsc --noEmit` gets slow enough to want incremental `tsc -b` caching. (TS house style +
the staged-config triggers live in `docs/law/Spine-TypeScript-and-Patterns.md`.)

---

## 3. The server package — tiers ARE directories

Read top→bottom = request flow. **Imports only flow downward in this list** (enforced).

```
packages/server/src/
├── entry/            composition root — wires everything, owns no logic
│   ├── index.ts          boot: migrate → supervisors → serve
│   ├── app.ts            Hono builder (middleware + mount)
│   └── http/             non-tRPC registrars (binary / multipart / healthz)
├── transport/        DRIVERS — thin; call DOWN into domain via front doors only
│   ├── trpc/{router,context}.ts + routers/<feature>.ts
│   └── jobs/             in-server background workers (workload poll loop)
├── domain/           BUSINESS LOGIC — one folder per feature, IDENTICAL template (§4)
│   └── <feature>/
├── ports/            op and port TYPES passed between domains, one file per domain in DOMAIN_TIERS order (D367)
│   ├── <domain>.ts       the ops a domain provides; only a higher-ranked domain imports it
│   └── <domain>.needs.ts the ports a domain declares for others to fill; any rank implements it
├── infra/            external adapters (I/O) — auth / storage / crypto / network / media
├── foundation/       read DOWN into by all; never reaches up — env · config · observability
└── primitives/       server-only PURE primitives (zero I/O, zero domain, no state, no env)
```

**Inside `entry/`, the order is** `auth` and the flag and gate files, then `contract`, then `import`, then `http`, then `app.ts`, then `boot`, then `compose`, then `lifecycle.ts` and `reset-owner-password.ts`, then `index.ts`. A driver or registrar never imports `compose/`.

---

## 4. The per-feature template — the legibility engine

Use the same role-based layout across domains. Create `<domain>/contract/views.ts` only for definitions the domain owns.
Import shared view shapes directly from `@orb/contracts`; do not create forwarding-only view files.
Define context types in the domain's `contract/`. Add `context.ts` only for dependency adaptation, operation binding or shared-state construction.
Use direct context construction in `service.ts` when no adaptation or shared state needs a separate builder.
Do not create forwarding-only context files or identity builders.

```
domain/<feature>/
├── index.ts        FRONT DOOR — the only legal external import. Re-exports the public surface.
├── service.ts      COMPOSITION ROOT — wires verbs + injected deps. ZERO logic.
├── context.ts      OPTIONAL CONSTRUCTION — adapts dependencies, binds operations or constructs shared state.
├── guard.ts        OPTIONAL 9th slot — the ratified `can()` authority seam (`requireAdmin`/`requireParticipant`):
│                   an I/O-touching, non-verb gate primitive. Allowed at ANY feature root (admin/chat/import).
├── contract/       THE TYPED SURFACE — the feature's "API README, as code" (no logic):
│   ├── service.ts      interface <Feature>Service   ← read THIS to know everything the feature does
│   ├── context.ts      context types, when separate from the service contract
│   ├── params.ts       every verb's *Params
│   ├── results.ts      every verb's *Result
│   ├── views.ts        domain-owned read models, when needed
│   └── errors.ts       typed domain errors
├── verbs/          THE ACTIONS — one verb per file, `createX(ctx, deps?)`:
│   ├── <verb>.ts       flat when few
│   └── <group>/        grouped + index.ts when many (e.g. books/, entries/, attachments/)
├── persistence/    ALL db access for this feature (queries only — no business logic)
├── substrate/      PURE feature-local helpers (zero I/O) — only if needed
└── <subsystem>/    NAMED internal subsystems, composition-injected (e.g. engine/ assembly/ memory/,
                    or themes/ duplicates/) — each typically {generate,retrieve,utils}.ts
```

**Navigate by structure — answer "where is…?" without opening a file:**

| Question | Answer (mechanical) |
| - | - |
| What does this feature *do*? | `<domain>/contract/service.ts` (the interface) |
| Where's the `X` action? | `<domain>/verbs/<action>.ts` |
| What shape does the client get? | `@orb/contracts`; domain-owned read models stay in `<domain>/contract/views.ts` |
| Where's the DB? | `persistence/` |
| Where's the pure logic? | `substrate/` or the named `<subsystem>/` |
| How do I enter from outside? | `index.ts` (only) |
| Who wires it? | `service.ts` |

**Subsystems are composition-injected.** A verb reaches a named subsystem, and one subsystem reaches another, only through ops the composition root (`service.ts` or `context.ts`) builds and injects. `substrate/` never mediates them, because it stays pure.

**Cross-feature dependency:** never a sideways import. A verb declares the *type* of an injected
cross-feature op in its `contract`; the runtime op is wired at the composition root (`service.ts` /
`context.ts`).

**`service.ts` is the only composition root.** Only `service.ts` calls the domain's `context.ts` builders and its `createXService`. An op wired outside the service, such as a tool definition, is exported from `service.ts` and built from its one context. Verbs, tools and loaders receive the context or an injected service. Not yet built: `docs/work/5174-a-domain-composes-only-in-service-ts-and.md`.

**`contract/` states its own types.** It imports types from lower layers and from other domains' doors, never from its own domain's implementation. Write an explicit interface, never `ReturnType<typeof …>` of an implementation.

**Inside a domain, slots import down only.** Lowest first: `codec/` and `contract/`, then `substrate/`, then `persistence/`, then the named subsystems and root singletons, then `verbs/`, then `service.ts` and `context.ts` and the contribution files, then `index.ts`. A domain constant that lower slots read lives in `contract/`, not at the domain root. Not yet built: `docs/work/5174-a-domain-composes-only-in-service-ts-and.md`.

**Domains depend one way.** Each server domain sits in a tier, lowest first: base, entities, rooms, features, room turns, host and aggregators (`docs/plans/package-and-domain-layering/design.md` holds the ruled table). These edges between domains are lawful:

- Use: a domain calls ops that a lower domain provides.
- Implement: a domain fills a port that another domain declares, either a lower domain's port, as regex fills chat's `ResolveRegexSources`, or a higher consumer's port, as plugin's reads and the workload contribution registry.
- Codec: a domain imports a lower domain's pure codec door, `domain/<domain>/codec/index.ts`, directly and nothing deeper (D376); the generated `domain-codec-door-<row>` dependency-cruiser rules refuse a codec import at the same or a higher rank.

An event, never an op, tells a higher domain that something happened in a lower one. A consumer receives named ops, never another domain's service or row types. An op or port type that two server domains read lives in the server ports tier with its params, `ports/<domain>.ts` for a use and `ports/<domain>.needs.ts` for an implement (§3, D367); `@orb/contracts` keeps only the wire. The generated `domain-tier-<tier>-<row>` dependency-cruiser rules refuse a use-port import at the same or a higher rank, as errors for each tier `tooling/src/floor/shared-facts/domain-tiers.ts` marks enforced. A ports file imports another ports file only of a strictly lower rank, and the generated `ports-file-imports-lower-ports-<folder>` dependency-cruiser rules refuse the rest as errors.

**Feature-root files are locked** to `index.ts` / `service.ts` / `context.ts` / `guard.ts` /
`teaching-contribution.ts` / `workload-contributions.ts` — the three root slots any domain may carry
are the `can()` authority seam, the model-teaching seam and the background-work seam (D117 ratified
the last as the cross-domain tenth slot) — plus individually-sanctioned domain singletons that fit no
verb/substrate/subsystem. The complete allowlist, always-allowed set included, lives in
`tests/server/layout.suite.test.ts`; anything else at the root is RED.

---

## 5. Tests — one central tree that mirrors `src` directories

**The mirror rule:** a test for code in `packages/<pkg>/src/<dir>/` lives in `tests/<pkg>/<dir>/`. The directory is a
prefix swap (`packages/<pkg>/src/` ↔ `tests/<pkg>/`); the file name says the behaviour the test proves, not the
module it touches. One test file may cover several modules of its directory, and one module may be proved by several
files. `tests/tooling/<tool>/<dir>/` mirrors `tooling/src/<tool>/<dir>/` when that tool exists (§9); flat
`tests/tooling` files and directories with no tool twin are exempt. `support/` and `e2e/` mirror nothing. The sibling legacy source is reference-only (`Spine-Testing.md` §2). A
`.suite.*` kind asserts one property across many modules, so it may sit anywhere in its package tree. **Kind by
suffix**: `.test.ts` (unit) · `.int.test.ts` (integration/db) · `.contract.test.ts` (golden/surface) · `.test-d.ts`
(types) · `.suite.test.ts`/`.suite.int.test.ts` (cross-cutting property suites). The node lanes are Vitest
`test.projects` selected by suffix in ONE config. **Browser lanes are Playwright, not Vitest** (Vitest browser-mode
hangs): `.ct.tsx` (component, Playwright CT) · `.spec.ts` (e2e) — separate runners.

**Presence is behavior, not a path.** Tests should import and exercise the production behavior they claim to cover. `Spine-Testing.md` §5 describes the product surfaces that need behavioral tests. D333 retires custom static presence enforcement.

Why central plus a directory mirror over colocation: the mirrored
directory gives each test one home, and the src tree stays clean. The fixture doctrine is composed
`test.extend` (over `beforeEach`/`freshDb()`).

**The test kit is a package.** `tests/support` is the workspace package `@orb/testkit`. It sits above the cake
beside tooling (§9). Its `package.json` exports map holds its doors and no root entry: `@orb/testkit/iso`, `node`, `node/helpers`, `node/composed`,
`node/rows`, `node/auth`, `node/arbitraries`, `ct`, `ct-corpus`, `browser`, `browser/spec`, `tooling` and `sdk`; each is a barrel in its world directory, and `tests/support/README.md` says what it holds. The checked-in compiler configurations own their environments: `tsconfig.tests-iso.json`, `tsconfig.node.json` and `tsconfig.tests-dom.json`.
The `test-helper-world-direction` rule in `.dependency-cruiser.ts` keeps the direction: iso imports no other world, node imports iso, browser imports both.

The kit holds deterministic inputs, production-derived builders, external-edge adapters and recorders. Product logic stays in its owning layer behind its public API. `Spine-Testing.md` §2 owns the server test composition home; rebuilt tests do not assemble another domain graph.

**Tests enter packages through their doors.** Tests import workspace packages through their public entry (`@orb/<package>`) or an exported subpath. They use the production composition root for integration behavior. D333 ends custom test-reach grants and enforcement; package direction remains in workspace dependencies and runtime composition. A server suite's reach to its own mirror is a native dependency-cruiser rule (`Spine-Testing.md` §2).

Two named exceptions replace copies. The browser world re-exports the client door's registry lists from
`@orb/client/compose`, the reviewed exception in `client-compose-door-only`. The kit takes tRPC types from the
`@orb/server` root, the type-only `AppRouter` bridge the client uses (`testkit-app-router-bridge`).

> **Authority: `Spine-Testing.md`.** This section is the mirror rule. The full
> policy — the tree (§2 there), the test projects, the mock/determinism doctrine, the
> factory contract, and the homes for the oracle + the esoterica + memory's 6 semantics — lives there.

---

## 6. The partitioning rule — what concept lives where

The rot mode is a concept with no single home. Each of these has exactly one, up front:

| Concept | Home | Notes |
| - | - | - |
| **Connection** (provider/model/credential/transport) | `domain/connection` owns the `user_connections` and `connection_bindings` tables and the provider rows; the `@orb/inference` runtime resolves a task through them | a connection is a per-user table row, never a settings value; separate from the preset; see [`Tier-3b-Providers.md`](Tier-3b-Providers.md) |
| **Generation config** (params/customParameters/sections) | the **preset** | preset = "how to generate," NOT the connection |
| **Credentials** | the `credentials` domain owns ALL of it (resolve + CRUD + metadata) | un-inverted: logic lives in the feature, not a `_shared` drawer |
| **Roles** (the `TASKS` tuple in `packages/contracts/src/inference/tasks.ts`) | the runtime's `roleClientsFor(funder)` bundle, folded per call over the funder's bindings | every role resolves through the runtime and the role clients; no domain resolves a role itself |
| **Regex** | a regex *library* + scope junctions (global/character/preset), assembled + executed by placement | the world-info pattern — one store, attached at scopes |
| **World info** | one books/entries store + scope junctions | the canonical scope-junction pattern (regex reuses it) |
| **Descriptive labels** | tags (one namespace + per-entity junctions); pending = a *status*, not a parallel store | analytics facets (genre/tone/keywords/themes) are a SEPARATE concept (discovery) |
| **Derived data** (digests/embeddings/themes) | an event-driven indexer (canon write → ContentChanged → coalesced workload) | free derived data runs on its own after an import: card embeddings always, chat-segment embeddings while Memory is on; paid derivation (memory digests) is offered behind the model-run confirm with its call count; no manual backfill scripts |
| **Turn economics** (tokens/cost/cache/timing rollups) | `stats` — the four per-owner rollups; ZERO vector tables | economics and semantics NEVER share tables: `stats` (economics) vs `discovery` (semantics) are disjoint + type-enforced (`stats-no-vector-tables` dep-cruiser rule + disjoint `messages` projections) |
| **Character cards** | the card IS a flat `characters` row (live identity + content); history = a standalone `character_snapshots` log that gates nothing | D28: no version table — git working-tree (`characters`) + commit-log (`character_snapshots`), browse + restore-in-place |

---

## 7. Static assurance

D333 retires the custom static gate catalog. Package resolution, TypeScript, dependency-cruiser and retained native lint remain. The architecture and product laws above still apply, but custom gate enforcement is no longer available.

## 8. Cross-cutting invariants (the laws no single file shows)

Rules that span multiple files or domains, enforced by convention and review, not one gate.
Promoted here from code comments so they are discoverable; the code stays the source of truth.

| Invariant | Home / detail |
| - | - |
| **ONE credential-mint site** — the brand-protected `ResolvedSecret` is constructed ONLY in the credentials substrate's mint; the brand is otherwise unforgeable. | `packages/server/src/domain/credentials/substrate/mint-secret.ts` |
| **Notifications are durable-first** — INSERT the inbox row, THEN publish to the bus; a crash between the two never loses a delivered notification (the inbox is truth, the bus is best-effort). | `domain/notifications` |
| **`notifications.record` is the ONE recipient chokepoint** — every producer routes through it. D60 rules that it refuses an agent-principal recipient (agents never hold an inbox); under D60's build-state rider that refusal is the design of record, not the tree — the agent-recipient op is absent from the bundle (`packages/server/src/domain/notifications/service.ts` and the header of `packages/server/src/domain/notifications/context.ts` state the same rider), while `USER_KINDS` in `packages/contracts/src/identity/index.ts` admits `agent` as a principal kind. | `domain/notifications` |
| **Wire event unions are secret-unrepresentable** — the chat/notification event unions are closed discriminated unions of strict objects carrying only ids + literals; a secret/credential field is not expressible, so it cannot leak onto the bus. | `@orb/contracts/{chat,notifications}` |
| **Settings has one writer.** `domain/settings` owns its KV table and exposes an opaque, registered-prefix port; each tenant owns its values' meaning. | `packages/server/src/domain/settings/persistence/kv.ts`; `SETTINGS_TENANT_PREFIXES` in `@orb/contracts/settings`; `orb/settings-kv-owner` refuses the table outside settings persistence |
| **`users`-read chokepoint + audit-ordering** — only `admin` + `sessions` read the `users` table (every admin read checks authorization first); audit ordering is check→write→audit, so a refused write leaves NO phantom audit row. | `domain/admin` |

## 9. Retained tooling

D333 retains Snap, design audit, motion tools, CPU capture and application development commands. Keep retained tools outside product packages. Keep shared infrastructure only when a retained consumer needs it. Do not restore the verify or gate framework.
