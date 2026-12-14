---
kind: law
status: active
updated: 2026-10-17
---

# Orbweaver — Spine: Testing

Testing policy: mirrored tests, isolated fixtures and production composition. `Core-0-Architecture-and-Structure.md` §5 owns layout. Native runner configs own execution.

## 0. The principle

Tests prove behavior or type contracts. Their filenames declare kind and compiler intent; they do not substitute for assertions. Native compiler, dependency and lint checks enforce their configured boundaries. Other rules remain review guidance. A rule that prevents a known silent regression needs a planted failing control and a valid passing control.

Measurement-budget qualification follows [D308](../adr/0308-hardware-scoped-timing-budgets.md). Use the test-kind capability policy rather than treating shared-hardware timing as a behavioral assertion.

## 1. Test kinds and execution

| Suffix | Compiler world | Executor | Purpose |
| - | - | - | - |
| `.test.ts` | Node | Vitest | Pure behavior and structural assertions |
| `.dom.test.ts` | DOM + Node | Vitest in Node | Browser-subject behavior that needs DOM declarations but no browser execution |
| `.int.test.ts` | Node | Vitest | Real persistence, I/O or composed service behavior |
| `.repo.int.test.ts` | Node | Vitest | Integration behavior that requires the repository resource |
| `.disk.int.test.ts` | Node | Vitest | Integration behavior that saturates host disk; runs alone after every other group |
| `.suite.corpus.int.test.ts` | Node | Vitest | Corpus-backed integration behavior with isolated fixtures |
| `.contract.test.ts` | Node | Vitest | Parsing, serialization and wire contracts |
| `.test-d.ts` | Node | Native TypeScript compiler | Type-only contracts |
| `.dom.test-d.ts` | DOM + Node | Native TypeScript compiler | Browser type contracts |
| `.ct.tsx` | DOM + Node | Playwright CT | Rendered component behavior |
| `.spec.ts` | DOM + Node | Playwright E2E | Full-stack behavior |

`.repo.int.test.ts` marks integration tests that use shared repository resources; `.suite.repo.int.test.ts` is its registered multi-module combination. `.suite.test.ts`, `.suite.int.test.ts` and `.suite.ct.tsx` mark a property spanning multiple source modules. They use the same executor as their family and may sit in any directory of their package tree.

Compiler world follows the contract being checked. Component props, element identities, refs and browser events require real DOM declarations. A successful Node compile alone is insufficient: React provides fallback DOM declarations that can make distinct browser types indistinguishable. Pure logic can remain Node-owned even inside a UI package. Do not classify every test by package directory or maintain per-component exceptions.

Runtime and compiler ownership are separate. A `.dom.test.ts` has DOM declarations but no DOM runtime; code that needs a rendered browser belongs in CT. Test-only helpers live in a test-kit world directory according to their dependency needs. Browser stories and component tests retain the DOM compiler world.

- `pnpm test <paths>` runs named Node tests. `pnpm test` runs the Node suite. `pnpm test:ct <paths>` runs named CTs; no path runs the full CT suite.
- `pnpm e2e:corpus:matrix` runs corpus smoke across authentication modes, chat styles and viewport projects. The runner clones canonical fixtures; Playwright configuration owns the matrix. CI runs one job per project with `pnpm e2e:corpus:matrix --project=<project>`.
- A local run on a copy of owner data never reaches CI. Disable the copy's enabled schedules, because intake refuses them. Write the private fixture with `pnpm exec node scripts/corpus-fixture.ts private <data-dir>`, then run `pnpm exec node scripts/corpus-fixture.ts matrix <fixture-dir>`. Run both in a loopback-only network and PID namespace; the private runner refuses any other network.
- `pnpm typecheck` runs the native compiler over checked-in TypeScript projects, including `.test-d.ts` assertions.
- `pnpm typecheck <tsconfig paths...> --extendedDiagnostics` prints the compiler's own counts, memory and per-phase times after each program, and nothing extra without the flag. `--generateTrace=<dir>` writes each program's trace to its own subdirectory of `<dir>`. For CPU and memory profiles, run the compiler by hand with `--pprofDir <dir>`; the header of `scripts/typecheck.ts` gives the command.
- Vitest and Playwright configs own collection and execution. Do not copy their file globs into another runner.
- Integration fixtures default to isolated resources and parallel execution under the shared capacity profile. Scheduling restrictions require a current resource or measurement reason; historical slowness does not establish serialization.

## 2. The tree

```text
tests/
├── support/                    the @orb/testkit package; no source mirror
│   ├── iso/                    platform-independent seams: frozen clock, seeded ids
│   ├── node/                   the Node-world doors — tests/support/package.json's exports map IS the door list; fixtures, factories/, db and Node drivers
│   └── browser/                browser helpers, the CT door and providers
├── <package>/                  mirror packages/<package>/src directories for registered workspaces
├── tooling/                    mirror tooling/src directories where a tool home exists
└── e2e/                        full-stack Playwright tests
```

A test lives in the directory that mirrors the source directory it covers, and its file name says the behaviour it proves. One file may cover several modules of its directory; prefer one feature suite over a thin file per module. `support/` and `e2e/` mirror nothing. A tooling test sits in its tool's mirrored directory when that tool exists; flat config tests and research subjects without a tool directory retain their documented exemption. D333 retires custom layout and presence enforcement.

A server suite runs production only through its mirror. A suite under `tests/server/<tier>/<name>/` runs that module through its door. A file directly under `tests/server/<tier>/`, and every `entry` suite, runs that tier's doors. Every suite may run the server primitives and name another door's types. Other production reaches the suite through the composed root or a testkit seam. A `.test-d.ts` may name its own module's internal types. A suite that imports another module's constant is listed with its reason in `SERVER_TEST_REACHES` (`.dependency-cruiser.ts`). Dependency-cruiser enforces this with the `tests-server-mirror-own-module`, `tests-server-mirror-own-tier`, `tests-server-front-doors-only` and `tests-server-type-contracts-own-internals` rules.

A suite under `tests/client`, `tests/inference`, `tests/kit`, `tests/contracts` or `tests/db` runs production only from the packages its package may import (`CAKE` in `.dependency-cruiser.ts`). It enters every package through a subpath that package's exports map declares. Kit, contracts, db and inference each mirror their package as one module, so the exports map is the door. A client suite under `tests/client/features/<name>/`, its stories included, runs only that feature's door and the client's other doors; a client tier suite runs no feature door. A story reaches another feature through the registries `@orb/testkit/browser` composes. Every suite may name another door's types. A `.test-d.ts` may name its own package's internal types; a client one names only its own feature's or tier's. Inference suites name only door types. A suite that needs a file no door admits is listed with its reason in `PACKAGE_TEST_REACHES`; a feature-private model stays off its door because a door forwards only what production consumes through it. Dependency-cruiser enforces this with the `tests-<package>-mirror-cake`, `tests-<package>-front-doors-only` and `tests-<package>-type-contracts-own-internals` rules, plus `tests-client-mirror-own-feature`, `tests-client-mirror-own-tier` and `tests-client-type-contracts-tier-doors`.

The sibling legacy source named in `AGENTS.md` (Test layout) is reference-only. It is not compiled or run by this repository. Use it to identify meaningful cases for rebuilt tests.

`support/` is the test kit, the workspace package `@orb/testkit`. A test imports it through one of the doors in the `exports` map of `tests/support/package.json`. A door is a barrel that names what tests may use; a helper no door exports is internal, and the kit's files import each other by relative path. Knip derives the kit's entries from that exports map, so a module no door or kit test reaches is reported as unused, and dependency-cruiser refuses a deep import (`testkit-doors-only`). The `tests/support/README.md` table says what each door holds. Every kit module lives in exactly one world directory: `iso/` needs neither Node nor DOM declarations, `node/` may use Node and the runners, and `browser/` holds browser and CT helpers.  `Core-0-Architecture-and-Structure.md` §5 owns the kit's doors and the two named exceptions.

`tests/support/node/server.ts` owns the server test composition root and delegates to production composition. Rebuilt server cases use this graph or call pure production functions directly. Builders use deterministic defaults or actual production operations. External-edge adapters and recorders belong in the kit; copied domain rules and alternate domain assemblies do not.

## 3. Determinism + mock doctrine

**Determinism — no wall-clock, no randomness in a test or factory.** The frozen clock is a plain injected DI object (`tests/support/iso/clock.ts`: `createFrozenClock(startMs?)` returns `{ now, advance, frozenAt }` — `now()` reads a mutable counter, `advance(ms)` moves it, `frozenAt` is the fixed start; `FROZEN_AT_MS` is the shared epoch every factory stamps rows from). It is NOT global-timer interception — there is no Luxon `Settings.now`, no `vi.useFakeTimers`; the composition root takes `now` as a dep exactly like production (`docs/law/Tier-5-Entry.md`), so tests exercise the real injection seam rather than a monkey-patched global. In package source, the `CLOCK_SYNTAX` entry of `no-restricted-syntax` in `eslint.config.ts` refuses a `Date.now` read, `Date()`, a bare `new Date()`, each also through `globalThis.Date`, and `performance.timeOrigin + performance.now()`; `packages/server/src/entry/lifecycle.ts` and `packages/kit/src/time/index.ts` construct the clock they inject. The client reads that clock as `timeLib.now` (`packages/client/src/lib/time.ts`). A `PerformanceEntry` offset becomes an instant by anchoring it to a `now` read, never to `performance.timeOrigin`, which falls behind the clock across a host suspend. Seeded ids come the same way (`tests/support/iso/ids.ts`, counter-backed). Do not use ambient `Date.now()`, `Math.random()` or unseeded `typeid()` in tests. A property test's generator is the same randomness: every run starts from the preset's pinned seed (§11), and `ORB_PROPERTY_SEED` is the one deliberate override. In every test, tooling tests included, `TEST_DETERMINISM_SYNTAX` in `eslint.config.ts` refuses the same clock reads and `Math.random` (`tests/tooling/eslint-package-syntax.test.ts`), and `node:crypto` randomness outside the `TEST_SECRET_HOMES` files that mint a credential or the run's own identity (`tests/tooling/eslint-test-randomness.test.ts`). An e2e name or socket id draws from `tests/e2e/support/run-names.ts`. A wait polls its lifecycle signal with `expect.poll` or `vi.waitFor`, and a duration reads `performance.now()`. A test needing time to move calls `advance()`, never a real timer. A test whose subject is a real `setTimeout` window that no injected clock can drive may use `vi.useFakeTimers`. Drive other timer bounds through an injected timer seam and trigger it directly in tests.

**Non-vacuity control — prove the guard path FIRES before trusting a negative assert.** A test whose whole point is "X is refused / dropped / blocked" is worthless if the setup silently never reached the guard — the negative assertion passes vacuously. The pattern: a POSITIVE control in the same test (or its sibling) that drives the guarded path to its allowed outcome under the same wiring, so a mis-wired fixture fails the control instead of green-washing the refusal. Exemplars: `db-batch-atomicity.suite` (proves the batch COMMITS before proving a mid-batch failure rolls the whole thing back) and `touch-target-floor.suite` (proves a compliant target PASSES before asserting an undersized one is flagged). Reach for a control whenever the assertion is an absence. A case whose every assertion reads a literal subject cannot fail; `orb/ct-negative-only-case` refuses it in every test.

**Mock doctrine — fake at the edges, inject at the root, never mock an internal module.**

- **DB:** a real `node:sqlite` `:memory:` database for `.int` (`freshDb`). Never mocked — the point of the cake is that persistence is real, cheap, in-process.
- **External execution:** script raw provider transport, SDK subprocess protocol, plugin-host or network inputs through the production root's execution seams. Keep native parsing, admission, funding, accounting and domain orchestration in production. A fake `RunChatTurnOp`, role client, Query or domain service does not replace these paths in rebuilt tests. Exhausted scripts refuse instead of cycling into a fabricated success.
- **Cross-feature dependencies:** wire actual production owners through the root. Inject only external edges, not a copied rule or a fake collaborator that stands in for business behavior. Never mock an internal module.

For signed external-protocol test inputs, use native timestamp defaults and verification under [D319](../adr/0319-native-protocol-time-in-scripted-test-edges.md). Business clocks, IDs and helper reads retain the determinism rule above.

Injected clocks model product time. External process, socket and browser completion require their actual lifecycle signals; a frozen clock does not establish physical completion.

**One module registry per worker.** The integration project runs with `isolate: false` and loads the composed-real warm through `setupFiles`, so a production module must not read the environment at import time and a test never stubs the environment before import. A test passes what it needs through the harness: `logLevel`, `debugToken`, `wireCapture`, `rpgTrace` and the owned directories (`tests/support/node/server.ts`).

Do not use `vi.mock` or `vi.spyOn` on an internal module namespace: they replace behavior for every importer. A spy on an object the composition root hands over stays legal.

## 4. The fixture + factory contract

**Fixture doctrine:** composed `test.extend`, never `beforeEach` sprinkled per file. `tests/support/node/fixtures.ts` exports the project `test` (typed, lazily-initialized — a fixture only runs if destructured); import `{ test, expect }` from `@orb/testkit/node`, never raw fixture modules. Fixtures grow as needs land (clock + ids today; a scoped `db` and caller fixtures join the same composed `test`, not per-file setup).

**Custom matchers (cap at 5):** each must appear in ≥10 sites or encode a domain invariant whose diff message beats a generic `toEqual`. No generic equality/impl-detail/framework wrappers. (Root config already enforces `expect.requireAssertions` — no assertion-free tests.)

**Factory contract** (every `support/node/factories/*.ts`):

- Pure builders derive valid deterministic defaults from canonical types and schemas. They use seeded ids and the frozen clock, never database or external I/O.
- Production-backed producers accept the nominal `ServerProducerRoot` from the real harness, not caller-supplied business callbacks. They call its production operations and capture canonical rows and outputs.
- Database-subject fixtures may construct valid rows from derived defaults and insert them directly. These fixtures do not replace production behavior in composed domain cases.
- Overrides preserve valid relations and schema constraints. Factories live in `support/node/factories/`; private corpus orchestration calls those homes.

## 5. The presence rule — what MUST have a test

The checklist below names product surfaces that need behavioral tests. D333 retires custom presence gates; no module is automatically checked for test reach. There is no blanket per-file coverage; it breeds assertion-free filler.

Prefer tests that import and call the production behavior they exercise. A type-only import or a mock of the subject does not exercise runtime behavior.

| Surface | Reached by |
| - | - |
| every `domain/<f>/verbs/*.ts` | a unit or integration test (the verb IS the behavior) |
| every tRPC router — an exported `router({…})` binding under `transport/` | a unit or integration test |
| every `persistence/*.ts` | an integration test against `freshDb` (queries are only "correct" against a real db) |
| every domain `contract/*.ts` and every `@orb/contracts` file declaring a zod schema | a contract test (parse + round-trip) |
| **every OTHER `domain/**` file with runtime logic** — `substrate/`, a named subsystem (`engine/`, `assembly/`, `memory/`, `themes/`…), `guard.ts`, a sanctioned feature-root singleton, a `contract/` file carrying real logic | a unit or integration test |
| infra/foundation files with runtime logic | a unit or integration test (security checks, adapters, dispatchers) |
| **every `entry/**` + `transport/**` file with runtime logic** — a boot step, a composition seam, an HTTP registrar, a job driver, a bus, a ladder primitive | a unit or integration test |
| every `@orb/inference` module with an emitted export | a unit, integration or contract test |
| every direct child of the client `data/`, `forms/`, `forms/editor/` and `state/` homes with a callable export | a unit or component test |
| every non-primitive `@orb/ui` logic module (`charts/`, `markdown/`, `stream/`, `content/`, `code-editor/`, `diff/`, `fuzzy-search/`) with a callable export | a unit or component test |
| every action a client `state/` file exports when it mints a store (a `use*` read-hook is not an action) | a unit or component test that calls it |

Each behavior surface should have tests for its contract and important failure paths. A test for a state action asserts the resulting state, including every channel a dual-write changes.

Coverage remains report-only. A coverage number does not prove that a test asserts correct behavior.

## 6. The "what to test" obligations, gathered

- **The "preserve exactly" esoterica** — each critical behavior becomes a named test at its mirror. Headliners: the GCM AAD byte-string `${userId}|${provider}`, the ZWSP in `neutralizeMacros`, the PNG dual-chunk + CRC, `storedVersion`-beats-probe, the last-owner / owner-immutability guard (D17), `deepMergeRequestBody` Layer-2 defense, every `ASSUMES(single-replica)`. The vLLM engine spawner and its death-couple live in the owner's infra outside this repository (D7), so no test here owns them.
- There is no differential oracle. Nothing on the tree is measured against neo.
- **Memory's chat-scoped semantics** — a "could silently regress" surface the oracle never covered either (memory is a rewrite, not a port). Each → a named `.int.test.ts` at the memory mirror.
- **Serde round-trip** — import → export → reimport hash-identical, a `.contract.test` invariant on the one serde core (`docs/law/Spine-Config-and-Serialization.md` §7.3).

## 7. Client / browser tests — native Playwright

Use native Playwright for rendered tests. Vitest browser mode is not part of this repository's test setup.

- **Component tests:** `*.ct.tsx` under `tests/`, `playwright-ct.config.ts`, `pnpm test:ct`. Plain `@playwright/test` mounts browser stories through `playwright/index.html`.
- **E2E:** `*.spec.ts` under `tests/e2e/`, `playwright.config.ts`, `pnpm e2e`. These tests exercise the running application and its wires.
- Choose the layer by the behavior in §10. A component test does not establish a full application journey.

### Composition and execution

The gallery uses the application's Vite configuration in `component-test` mode. It retains the React Compiler, StrictMode, styles, assets and early Zod configuration. It owns a loopback server without backend proxies or probes. Never reuse the developer's server or data for a component test. A cold first run must succeed without automatic warm-up navigation or test retries. Under `pnpm unwired coverage` the build skips the React Compiler, so browser branch hits are the source's own; a CT or e2e pass or failure under that command is not a test verdict.

Component tests run development React: the CT server sets `NODE_ENV`, and the gallery keeps `import.meta.env.DEV` false so a story mounts the shipped product branches. Production build and E2E qualification remain separate. StrictMode can repeat render and effect setup; preserve correct cleanup rather than disabling it for a failing story. A story seed runs in render, so StrictMode runs it twice; keep it idempotent.

`CtProviders` supplies shared UI chrome. Client stories use `CtClientProviders` from `tests/support/browser/ct-data-providers.tsx`: actual production data defaults, registry factories, provider order and notification mapping. Primitive isolation uses `CtIsolation`; registry variants use `isolationRegistry`. Do not copy an application assembly into a story.

Stories live beside their tests, outside production source. The gallery discovers `*-stories.tsx` and the browser support's `*-fixtures.tsx` modules. Each named export describes a rendered scenario. Keep state, callbacks, JSX composition and intentional keyed remounts inside the browser story.

### Authoring and types

Import `test` and `expect` from `@playwright/test`. Corpus-backed cases retain the existing `@orb/testkit/node/ct-corpus.ts` fixture.

Import story components with `import type`. Call `mount<typeof Story>(id, props)` so TypeScript checks both initial and updated props. Use exact repository-relative module paths without `.tsx`, followed by `/ExportName`; the gallery accepts no suffix matching. Unknown IDs reject at runtime. Explicit story types check props, not the relationship between the string ID and its type.

ESLint rejects untyped `mount()` calls, inline JSX, inline callback props and runtime story imports in CT specs. These syntax restrictions guide ordinary authoring; they do not prove semantic coverage or resolve arbitrary aliases. Dependency-cruiser keeps browser stories away from Node/server implementation, and compiler worlds retain their separate declarations.

Plain data crosses the mounting boundary. Stories create callbacks and expose their observable effects through the rendered surface. Do not pass Node callbacks or replace application modules.

### Navigation, updates and teardown

- Register network routes and `page.addInitScript` before mounting. Native `mount()` navigates to the gallery before invoking the story.
- Use configured `baseURL` for pre-mount origin calculations; the page can still be `about:blank`.
- An init script runs in child frames too. Restrict instrumentation to the main frame when that is its actual subject.
- The returned locator is the gallery's `#root`, not the component's first element. Query the intended subject within it; use page locators for portals.
- `component.update(props)` replaces props while retaining the React root and component state. Omitted props return to their component defaults.
- `component.unmount()` releases the React root. Await it when asserting cleanup. Repeated native `mount()` calls navigate fresh; use `update()` for state-preserving transitions.
- Keep query clients and document leases owned by the existing testkit runtime. Corpus fixtures retain private clones, real admission and joined request teardown.
- Unknown stories and uncaught render failures must reject mounting, not return an empty successful locator.

### Network and rendered assertions

Stub only external execution and network boundaries. `routeTrpc` fails the native Playwright test for an unlisted procedure, even when the component handles the transport failure. Script errors and terminal subscriptions explicitly. Service workers stay blocked so they cannot shadow request interception.

Use accessible roles, labels and retrying web assertions. Observe the rendered result, not only a request count. A story mounting a suspending component uses its production `QueryBoundary` wiring.

A fixed-array responder does not prove server filtering. Use request-aware responses for the UI contract, and retain integration coverage through the real operation for server behavior.

CDP media emulation can survive context reuse. State the full media state, including `no-preference` for unused features. Font settling belongs to gallery startup, before geometry assertions.

Timing samples are measurements, not completion barriers. Use actual lifecycle signals and settled rendered state. A negative assertion needs a valid positive control or a completed operation, not an arbitrary delay.

Do not infer source identity from an old cache. A controlled source defect must be observed in the served module before treating its failure as evidence.

Run named CTs with `pnpm test:ct <paths>`. Native Playwright owns the server and browser lifecycle; a startup or module-transform failure is not a component verdict. Shared provider or registry changes require rendered checks even when Node tests pass.

## 8. Tags (Vitest 4.1+) — the runtime axis, orthogonal to suffix

`tooling/src/floor/testing/test-tags.ts` owns the registered Vitest tag names and options. The runtime uses `strictTags: true`; the test-only ambient augmentation derives the same closed name union for TypeScript. Register a tag when a real test needs it, rather than reserving hypothetical categories. The `slow` tag preserves a 30-second timeout without adding retries. Select tagged cases through native `--tagsFilter=slow` or a negated expression.

Tags describe cross-cutting test requirements; suffixes retain test kind and compiler-world meaning. Tags filter callbacks after module import, so they cannot isolate import-time side effects or supply repository/process capabilities missing from the runner.

Playwright uses its own `@smoke`/`@live` tags: `pnpm e2e:smoke` selects smoke cases, while real-provider cases remain opt-in through its live entry point. The shared `E2E_LIVE` spelling expresses operator intent; each runner retains its native selection mechanism.

## 9. Tests run the product

A test proves what ships. Helpers, stories and fixtures must follow a product change without edits.

This section governs product tests, including the shared builders under `tests/support`. Tests for retained application-development tools belong in their tool mirrors.

The same rule holds for a tool under `tooling/src/<tool>/`, with its index as the door:

- A suite under `tests/tooling/` imports a tool only through that tool's `index.ts`. `pnpm depcruise:tools` refuses any other import. The shared floor under `tooling/src/floor/` stays importable.

- An index exports what the tool's own CLI, scripts and sibling tools run. An export that only a test reaches is a test-only door. Delete it, or drive the case through the production function it wraps. `pnpm knip:tools` lists each one at its home file.

- **Call production; never copy it.** A harness, fixture or story calls the production function, query, predicate, reducer or default. If the rule is private to a compose closure or a `.tsx` file, export it or move it to `@orb/contracts` or `@orb/kit` first. A test-side copy of production logic is a defect.

- **Derive types.** Take wire and row shapes from the contract, `inferOutput`, `TrpcInput`, `TrpcWireOutput` or the `AppRouter` type. Never hand-declare a shape production owns. Cast only to feed a refusal path bad input, with the reason beside the cast.

- **Import constants.** Labels, ids, defaults, limits, tokens, timings and contrast floors come from their production home. If a CT cannot import a `.tsx` value, move the value to a zero-import `.ts` module.

- **Seed through real builders.** Write rows through the production verb or a root seed from `@orb/testkit/node/composed`. Never mint a state production cannot produce. Only persistence suites under `tests/db/` and `tests/**/persistence/` insert rows directly, through `@orb/testkit/node/rows`; dependency-cruiser refuses every other importer (`testkit-rows-persistence-only`), and ESLint refuses a database write anywhere else (`orb/no-direct-row-writes`). The lint judges call sites, so a state the product can no longer produce has one enumerated home, listed under the testkit README's sanctioned historic states.

- **Read through real verbs.** Assert what a user can observe through the production read verb or the wire. A case whose subject is storage, such as a ledger, a vector, a lock or an untouched row, lives under `tests/db/` or a `persistence/` directory and says so in its header. ESLint refuses a database read anywhere else (`orb/no-direct-row-reads`).

- **Mount the real door.** CT harnesses call production registry factories and mount their actual provider stack. Equal copied lists are not the production door. Stories mount the real surface and stub only the network edge. Browser-world stories, fixtures and support cannot value-import server implementation; native dependency-cruiser owns that boundary and preserves the type-only bridge.

- **State the expected value.** An expected value built by the production call the subject runs is wrong whenever the call is wrong, so the case cannot fail. Legal shapes: a round trip of the expected binding, an equivalence whose case also pins the call's output with a stated value or a `.not` comparison, and a schema `parse` over two real reads. `orb/no-subject-derived-expected` refuses the rest in every test.

- **Snapshot the product.** Build an aria or text snapshot from what production renders, never from a hand-listed roster.

- **Smoke the running app.** e2e specs drive the real stack headless for the core flows. They run on a committed synthetic corpus written by the seed tool, so CI needs no private data. A local run may point at a copy of the owner's data; that copy is never committed.

- **Share setup.** Move repeated setup to a builder in the same file or in `tests/support`. Split a test file by concern before it is too large to review.

- **A mirror is an import, not a filename.** A mirrored test imports its module and exercises its exports. A file at the mirrored path proves only that the file exists.

## 10. Choosing the test layer

Give each failure mode a primary test home. Choose the least expensive layer that exercises the actual behavior.

| Layer | Owns | Does not replace |
| - | - | - |
| Unit | Pure production calculations, reducers, formatters and transformations; inexpensive input permutations. | I/O or business behavior reconstructed with fake services. |
| Contract | Real schema acceptance and refusal, serialization, round trips and stored-data compatibility. | A hand-written schema copy or a browser journey. |
| Type | Invalid IDs and combinations, required inputs and inferred outputs under the owning compiler world. | Runtime authorization, persistence or resource cleanup. |
| Server integration | Business rules, ownership, transactions, cancellation and lifetimes through production composition and real persistence. | UI behavior or a copied implementation. |
| CT | Real component interactions, controlled loading/error/empty states, focus, accessibility, geometry, viewports and themes. | Complete application journeys over a fabricated backend. |
| E2E | Important journeys connecting the browser, authentication, transport, server, persistence and visible result. | Every lower-layer input, permission or presentation permutation. |

Use the real HTTP entry for HTTP-specific integration cases. An internal caller does not prove cookie, CSRF or request-authentication behavior.

Script external execution at its real boundary. Ordinary application coverage does not require live model-provider execution.

A suite groups related cases; it is not another test layer. The `.suite` suffix does not require duplicate standalone or global tests.

Retain cross-layer coverage only when it catches a distinct failure. Record that distinction in the batch's case map. Do not repeat an edge-case matrix at every layer.

For settings, integration owns sibling-field preservation and concurrent writes. CT owns pending/error presentation. E2E owns saving through the browser and observing persistence after reload.

Use risk and distinct behavior to choose cases, not test-count targets, coverage percentages or per-file quotas.

Move flow-walking route and app-shell CT cases to corpus e2e. Keep component, measurement and controlled-state cases in CT.

## 11. Property tests

A property test states an invariant over a generated input space, and it earns its place when the space is too wide for examples and the invariant is stronger than "does not throw". Example tables keep the cases a reader can name; a property covers the permutations nobody will write. Each property must fail on a planted break before it lands.

Its generator is test randomness, so §3 applies: every run starts from the preset's pinned seed, never the clock. The one preset is `tooling/src/floor/testing/fast-check-setup.ts`, exported as `@orb/tooling/floor/testing/fast-check-setup` and installed for every Vitest project by the root `vitest.config.ts` `setupFiles` list. It pins `PROPERTY_SEED`, the run count, verbose failure reporting and a time limit. `ORB_PROPERTY_SEED` is the deliberate way to search another space; the preset reads it, a suite never does. A failing run prints its seed and counterexample: pin the counterexample as that property's `examples` entry and leave the seed alone.

A suite writes `fc.assert(fc.property(...))` inside its ordinary `@orb/testkit/node` `test()`. `@fast-check/vitest` is not a dependency: these properties are synchronous and need no per-test runner integration, and the composed `test` already owns fixtures. Inputs come from one arbitraries module per package, under `tests/support/node/arbitraries/index.ts` and reached through `@orb/testkit/node/arbitraries`; a suite never hand-rolls a generator. The arbitrary states the boundary as well as the middle, and the property asserts that its sample reached both sides — a sample that never crosses the boundary proves the easy half alone.

## Esoterica (must-preserve facts)

- The fixture is the composed *production* wiring with the model scripted — tests exercise the real injection graph, not a parallel test-only assembly. A divergence between test and prod wiring is a bug.
- **`isolate: false` for every Node project** (one module registry per worker, §3): a module must not read the environment or keep state at import, and a suite must not depend on a fresh registry. Root mock/global/environment cleanup remains inherited by every project. Database integration fixtures own their in-memory databases; resource isolation is what makes parallel execution correct.
- **Timeout scaling and measurement validity differ.** `scaledBudget` stretches completion deadlines. `labelRateLoad` flags a measured test as `load-suspect` when contention prevents judging its threshold; the measurement still runs and its number remains available. The supervisor surfaces the task metadata. A wider deadline cannot make a dropped-frame percentage valid, and a browser dependency alone does not make an assertion a measured-rate test.
- Determinism is a *correctness* property: the frozen clock is what makes the rolling-pair breakpoint and memory-recall ordering assertions stable turn-to-turn.
