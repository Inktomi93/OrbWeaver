# Testkit authoring contract

Read this before adding tests, stories or test helpers. Testkit supplies production composition and controlled external execution, not replacement application logic.

[Spine-Testing](../../docs/law/Spine-Testing.md) owns testing policy. This guide identifies the authoring path and its enforcement. The [test-foundation plan](../../docs/plans/test-foundation/design.md) owns restoration decisions and remaining work.

## Authoring checklist

The checklist for every new or changed test is in [the test authoring rule](../../.claude/rules/test-authoring.md). The sections below own the detail each step links to.

## Choose the behavior and layer

Choose the least expensive layer that exercises the actual behavior. Use the layer table in [Spine-Testing §10](../../docs/law/Spine-Testing.md#10-choosing-the-test-layer).

- Use unit and contract tests for pure calculations and boundary input permutations.
- Use server integration for authorization, persistence and business behavior through production composition.
- Use component tests for rendered states, interactions, accessibility and layout.
- Use E2E for journeys connecting the browser, authentication, transport and persistence.
- Keep overlapping coverage only when it catches a distinct failure.

Before restoring a reference case, consult the [restoration register](../../docs/plans/restoration-register/design.md). Compare assertions and record keep, rebuild, move or drop decisions in the existing work item. An unreviewed area is not evidence of missing coverage.

## Use the maintained entry points

Import testkit through the doors its `package.json` exports. A door is a barrel that names what tests may use; a helper a door does not export is internal to testkit.

| Door | Holds |
| - | - |
| `@orb/testkit/iso` | pure helpers every world may import: the frozen clock, seeded ids, finite reply plans, corpus readers, wire shapes |
| `@orb/testkit/node` | the vitest `test` and `expect` with their fixtures; it registers fixtures at import, so only vitest files import it |
| `@orb/testkit/node/helpers` | Node-side helpers that never load the server graph at import; Playwright configs and scripts may import it |
| `@orb/testkit/node/arbitraries` | the generated inputs a property test draws: one module per package that needs domain shapes (`kit.ts`: CEL programs and native-safe patterns; `server.ts`: the card emitter's `ExportCardFields`; `inference.ts`: a generation capability value, and a model with every spelling of it beside the models that share its name). A suite imports the arbitrary, never a hand-rolled generator; the seed and run budget are the preset's (`tooling/src/floor/testing/fast-check-setup.ts`, Spine-Testing §11) |
| `@orb/testkit/node/composed` | the server harness, fresh boot with shipped themes (`createFirstBootHarness`), database, root seeds that run production verbs and return only ids and the verb's own outcome (never a row read back), read helpers that call production read verbs (`readRoomCanon`, `readAccounts`), corpus producers and chat composition, a root's own log and trace rings (`root.observability`), a loopback external peer (`servePhysicalPeer`), the production OIDC owner over a root (`configureOidc`) and the agent-sdk route over one scripted child (`sdkRoom` for a chat room, `physicalSdkScenario` for a suite without one), and a room on a reported and an estimated metered route over a frozen clock (`meteredRoom`); it loads the server graph |
| `@orb/testkit/node/auth` | sign-in through the product's login path for each auth mode: `createAuthModeRoot`, `forEachAuthMode`, `signIn` and the per-route steps under it, and the authorization kernel's role reads (`isOwner`, `isAdmin`, `can`); only vitest files import it |
| `@orb/testkit/node/rows` | direct row builders for persistence suites under `tests/db/` and `tests/**/persistence/`, including suites on a pre-migration schema where production verbs cannot run: `makeUser`, `seedUser`, `seedChatRow`, `seedCharacterRow` and `seedMessageRow`, the raw readers `captureSdkSessionRows`, `captureTurnRows`, `capturePluginRows` and `captureRpgSnapshot`, and the `factories/rows/` tier behind it: a `<seed>Rows` twin per door seed that also reads the rows its verb left (the `Rows` suffix marks a function that reads rows, whether or not a door twin exists), and per-domain captures; dependency-cruiser refuses every other importer. Composed suites mint users with `harness.actor`, which runs `sessions.ensureUser` and the owner's audited admin verbs, or `sessions.provisionIdentity` on an unclaimed root; the harness seeds its owner through boot's `seedOwner`, and fixtures read ids back from the root |
| `@orb/testkit/ct` | Playwright-side helpers for component specs: declared tRPC and socket interception, section navigation, `absenceWindow`, `noticeToast` |
| `@orb/testkit/ct-corpus` | the Playwright `test` and `expect` that mount against a corpus-backed server |
| `@orb/testkit/browser` | production-backed providers, the registry door and isolation helpers a story mounts in the browser |
| `@orb/testkit/browser/spec` | Node-side helpers a component spec drives the page with: contrast and prose measurement, the over-art contrast read (`paintedArt`, `landedMutedContrast`), wire types |
| `@orb/testkit/tooling` | the vitest `test` and fixtures for tooling tests |
| `@orb/testkit/sdk` | what a spawned SDK stand-in process imports |

To publish a helper, add its name to the door's barrel. Inside testkit, use relative imports. Follow [the test layout and world rules](../../docs/law/Spine-Testing.md#2-the-tree).

Own a database with `using`, declared before the graph that borrows it, so the graph closes first. The harness borrows a supplied database, because a suite can run several roots on one.

```ts
using held = await freshHeldDb();
await using root = await createServerHarness({ db: held.db });
```

Give a `createDb` handle its owner with `ownDb(await createDb(url))`. When a stack must own the database, pass it to the stack: `const db = stack.use(await freshDb()).db`. Read `held.db` as a member. A destructure of a holder reads as a second acquisition to `useDisposables`.

Give a file-backed handle its owner with `await using held = ownFileDb(await createDb(url))`. Disposing it runs `preCloseHousekeeping`, so the file is whole for the next reader. Open it in a block when the file is read after the close. Use `ownDb` for a handle opened only to inspect a file.

A helper that builds and returns a root opens `await using construction = new AsyncDisposableStack()`, passes the root to `construction.use(...)`, and calls `construction.move()` before it returns. A throw during setup then closes the root. Return the moved stack's `disposeAsync` when the helper owns more than the root.

Call production operations and registry factories. Derive inputs from their contracts, builders or corpus. Script external execution at its real boundary. Do not replace domain services, authorization, persistence or application modules with fabricated behavior.

## Script replies with a finite plan

Script an ordered reply list with `finiteReplies` from `@orb/testkit/iso`. Declare the plan before the root that spends it, so disposal runs after the root settles.

```ts
using plan = finiteReplies("greeting", ["First reply."]);
const physical = createCorpusProviderExecution({ ...corpusOptions, completion: () => ({ text: plan.take(), toolCalls: [], usage }) });
await using root = await createServerHarness({ providerFetch: physical.execute });
```

- `take` returns the next reply and refuses past the end. The plan remembers the refusal and throws it again at disposal, so a caller that swallows it still fails.
- `peek` reads the next reply without spending it.
- Disposal refuses a plan with replies left. A spare reply claims a request that never happened, so a case that needs fewer replies queues fewer.
- Disposal runs in reverse order, so write the plan above every `await using` in its block. The `OWNED_DB_RESTRICTIONS` rule refuses a plan declared after one, and a plan helper joins its `REPLY_PLAN_ACQUISITIONS` list in the change that adds it.
- A room helper writes `const nextReply = construction.use(finiteReplies(label, replies)).take` before its root, then returns the stack's lifetime with the room. `coreHttpRoom`, `textRoom`, `followupRoom`, `personaRoom` and `openAiServer` own their plans this way, so their callers pass replies and nothing else.
- A root shared across cases takes `coreDispatchRoom`, and each case owns its plan.

## Keep helper compiler worlds separate

Keep root, server and data preparation in Node-rooted helpers. Import Playwright's `Page` as a type when those helpers need request-routing APIs.

Put DOM/evaluate page drivers in `tests/support/browser/` and export them through `@orb/testkit/browser/spec`. Keep server composition and corpus initialization out of that door's dependency graph. Compose Node preparation and page drivers in the CT spec. Seed browser state before mounting.

The native tsconfig files select compiler populations. Dependency-cruiser checks Node-rooted helper imports, including type-only dependencies. Changing a filename does not repair mixed responsibilities. Browser mounts still cannot reach Node or server implementations.

Keep portable helper implementations in `tests/support/iso/` and their executable self-tests in `tests/support/node/iso/`. The self-tests use the Node runner; the helpers retain their independent ISO compilation.

## Sign in through the product

Use `@orb/testkit/node/auth` for any case that needs an authenticated request.

1. Build a root in one mode with `createAuthModeRoot(mode)`, or run the case under every mode with `forEachAuthMode(name, body)`.
2. Mint accounts with `mintMember(root)` and take the owner with `ownerSubject(root)`.
3. Call `signIn(root, who)`. It returns the request `headers`, the admitted `viewer` and the `principal` the request seam admits for direct verb calls.
4. For a direct call to a verb that spends the caller's own account, take the Principal from `root.requestPrincipalFor(userId)`. It admits through the seam's cookie path with a real session, so a disabled or agent account throws. `root.principalFor` is the stored-id resolver, and `tsc` refuses its Principal at `ownFunderOf`, as `tests/server/entry/auth/request-principal.test-d.ts` shows.
5. Send `headers` with every `root.http.request`.

`signIn` drives the mode's own login path and reads `sessions.me` back. A product refusal throws `SignInRefusal` with the HTTP status; `trySignIn` returns it instead.

| Mode | Login path |
| - | - |
| `single-user` | the owner's un-credentialed request from a loopback peer; a member gets the password route's answer |
| `local` | `POST /api/auth/login` with the account's password |
| `oidc` | the authorization-code flow against the scripted issuer; an unbound owner presents the boot claim code |
| `forward-header` | the proxy's signed JWT header for the account |

Branch a case on the capability, never on the mode name. `AUTH_MODE_CAPABILITIES` in [node/auth.ts](node/auth.ts) is the table:

| Mode | `members` |
| - | - |
| `single-user` | false |
| `local` | true |
| `oidc` | true |
| `forward-header` | true |

`members` means a second account can sign in. `ownerFallback` reads the product's unset `AUTH_FALLBACK` default, `AUTH_MODE_DEFAULT_FALLBACK` in `@orb/server/foundation/env`, and every door root composes that default. Multiplayer surfaces also need the product's `app.multiHumanCapable()`, which `local` turns on only with the `localMultiUser` app setting.

## Turn a production env knob

A root composes over one parsed env record, built through the production parse. `ENV_SEAMS` in [node/env-seams.ts](node/env-seams.ts) gives every env schema key and every machine fact the parse reads one row. A root runs on a bare-metal test machine with a fixed name unless its `containerMarker` or `hostname` option says otherwise:

| Kind | The key | The door |
| - | - | - |
| `seam` | a harness option writes it into the record | the row's `option`: `env` for a raw value, else a named option such as `logLevel`, `bindHost` or `oidc` |
| `composed` | the harness derives it from the root itself | none; the row's `derivation` says how |
| `deploy-only` | no test root reaches it | none; the row's `reason` says why |

1. Find the key's row. Set a raw row with `createServerHarness({ env: { ["KEY"]: "value" } })`, and a named row through its option.
2. Read the result through the product. The record is the dependency production composes with, so a seam reaches the read the key reaches in production.
3. Put the auth posture in `env`. Use `authConfig` only for a pairing the parse refuses, such as `single-user` with `deny`. A corpus capsule and `createCorpusHarness` take the posture the same way; a resumed corpus root defaults to `local` with `deny`.

The `env` type takes only raw rows, so a key with a named option, a composed key or a deploy-only key fails to compile there. An untyped caller, such as a script a case evaluates, has the key refused when the root is built. A new schema key fails `tsc` until it has a row. Give it a raw row unless a named option already writes that concern.

## Author a component case

Follow the [native gallery contract](../../docs/law/Spine-Testing.md#7-client--browser-tests--native-playwright).

1. Put the browser composition in a named export of a `*-stories.tsx` module beside the test.
2. Mount client features through the existing production-backed providers. Name justified primitive or registry isolation explicitly for review.

   An isolated component that needs root-carried appearance values may explicitly wrap its content in `CtAppearanceChannels`.
   It runs the production channel writer and cleanup over schema defaults plus the named overrides; it does not replace AppShell or test appearance persistence.
3. Import the story with `import type` in the spec.
4. Call native `mount<typeof Story>(exactStoryId, dataProps)`. Keep callbacks and state inside the browser story.
5. Register network handlers and initialization scripts before mounting. Use configured `baseURL` before the first navigation.
   A shell mount takes its Home reads from `createShellAmbientReads(corpus)`. Pass any other procedure the subject sends to `serveCorpusProcedures`, which runs the exact request on a corpus root's internal caller. Its optional third argument fails a chosen request, or holds it with `holdServed()` until `release()` lets the server answer; no hold carries data of its own.
6. Assert the rendered outcome using accessible locators and retrying web assertions.
7. Use `update()` for state-preserving prop changes. Await `unmount()` when proving disposal.

The gallery uses the application Vite pipeline, development React and StrictMode. It does not replace production build or E2E qualification.

Runnable examples:

- [Header rendering and prop updates](../client/components/list-pane-header.ct.tsx)
- [Production providers and cache lifetime](../client/compose/client-mount.ct.tsx)
- [Corpus-backed media and real blob reads](../client/features/chat/components/media-lifetime.ct.tsx)
- [Gallery startup and failure behavior](browser/gallery.ct.tsx)
- [Native mount and update type contracts](browser/gallery.dom.test-d.ts)

## Audit a rendered product surface

Use the [native product walkthrough](../../docs/plans/surface-walk/design.md) for reusable full-stack checkpoints with axe and document web-vitals evidence.

Use `auditSurface` from `@orb/testkit/browser/spec` with a named scope, the expected loaded/empty/error state, a nonempty tuple of concrete rendered witnesses, and the checks to collect. `SurfaceAuditRequest` is exported type-only through `@orb/testkit/ct` so Node-side scenario builders do not import browser implementations.

The audit waits for the witnesses, verifies their page and scope ownership, and only then waits for DOM stability and collects findings. Its result exposes only the requested checks, in both its type and its own fields; an unrun detector is not an empty-success result. A quiet shell or skeleton is not data readiness. Product censuses share an exhaustive local scenario table over the production surface vocabularies; an empty or error scenario must witness its own actual state. Types enforce the nonempty input, while scenario review and held-read controls establish that the chosen witnesses represent the intended subject.

Raw name, form, density and type-ramp collectors stay internal to their owning testkit probes. They are not a product-audit shortcut. Do not replace the witness with network idle: unrelated pending reads and streams may remain active.

Native surface walks reuse a local owner snapshot outside Git and keep datasets and evidence outside the checkout and CI. Each disposable clone retains embeddings and plugin consent; production operations pause only its copied schedules, and service jobs stay off. Native admission records canonical managed showcase upgrades separately from source provenance. The admitted original-subject census excludes replacement bundle assets. Other subject or consent changes still refuse startup. This workflow retains the production plugin sandbox. Generation uses one owned scripted loopback peer through a new disposable connection. Synthetic memory queries retain the canonical corpus embedding wire without network calls or vector-generation changes. Owner embedding targets and other provider or SDK execution stay refused. Production settings temporarily admit the exact scripted ports on the copy, then restore the effective allowlist. The walk root's own record lifts the windowed rate-limit floors and the copy drops any stored cap override, because every case spends one owner's buckets. `tests/server/entry/rate-limit-gate.int.test.ts` owns the buckets. Original funding bindings and credentials remain unchanged at boot. This does not claim host-wide network isolation. The separate `corpus-fixture private` and `matrix` workflow retains its namespace requirements in [Spine-Testing](../../docs/law/Spine-Testing.md).

`prepareSurfaceData` and `openPreparedSurfaceRoot` are private construction/provenance exceptions beside `createCorpusCapsule`. Their raw plugin-consent and embedding-state metadata serve admission and parity, not verb-suite seeds. Their row homes remain explicit in ESLint; ordinary direct and indirect row-reader exports stay refused.

Run representative raw-audit component cases with `pnpm e2e:surface:controls`. `LOCAL_SURFACE_CONTROLS` in [the CT configuration](../../playwright-ct.config.ts) owns their local selection and ordinary CT exclusion.

## Republish the corpus fixture

The committed synthetic corpus lives in `node/corpus-data`. Republish it when a contract it captures changes.

1. Run `pnpm exec node scripts/corpus-fixture.ts publish <new-directory>`. The directory must not exist.
2. Replace `node/corpus-data` with the published directory.
3. Format the JSON the publisher writes — it is minified, and the committed copy is formatted: `pnpm exec biome format --write tests/support/node/corpus-data/corpus.json tests/support/node/corpus-data/replay.json`.

A case that measures first-boot geometry (a reserved box, an empty library) reads the `firstBoot` cohort, captured from a fresh server, not the finished corpus graph, which settles taller because it holds more themes, accounts and connections.

`CorpusWire` and `CorpusRead` describe raw publication data. The loader and composed capsules return `CorpusPlayback`: its captures carry private runtime custody bound to the actual procedure, selected viewer and immutable input/output. Pass the expected viewer explicitly to both captured responders and `createShellAmbientReads`; use the root's `ownerId` or the selected `corpusViewer.userId`, not inferred agreement among records. Viewer selection is fixture routing, not HTTP authentication.

Do not spread a capture to change a request, output or viewer. A copy remains inspectable/serializable raw data, but cannot answer playback, even behind a cast. For a new finite request, `captureCorpusRead(root, viewerUserId, path, input)` through `@orb/testkit/node/composed` executes the actual root operation and admits its result. For changing application state or arbitrary pagination, use `serveCorpusProcedures`. Raw hydrators remain available inside testkit for malformed/forward-wire and publication tests; they do not mint playback.

Publishes from one tree are byte-identical: every producer draws ids from the injected id source in a fixed order. One clock advance wakes every workload lane, so a producer settles the work it admitted on one lane before it admits work on another, and `settleCorpusWorkloads` refuses to advance while two lanes hold active rows. Detached work, such as a turn's memory build, a sign-in's user seed or the automation a write fires, settles through `root.settleBackground()` before the producer's next write. A corpus root is built with `refuseUnsettledWrites`, so an internal tRPC mutation that starts while that work is still running is refused and named; `node/unsettled-write-guard.int.test.ts` plants such a write. `node/corpus-determinism.int.test.ts` compares a plain publish with a second plain one, one under scripted provider latency, and one whose internal tRPC calls wait before they run (`callerStallMs`); a missed settle before such a call splits the stalled publish. Calls made through `root.services` or HTTP are not stalled. `node/corpus-fixture-schema.test.ts` parses the committed fixture against the current published-corpus schema with the Node tests and names each missing or extra field. The same determinism file also compares the committed corpus with a fresh publish from the tree, JSON by value and the database by bytes, so a corpus published before a change to its inputs fails and names each file and table row that moved; republish it as above.

## What is enforced

| Contract | Enforcement |
| - | - |
| Tests import testkit only through its doors, and a kit module no door or kit test reaches is unused | The `exports` map in [package.json](package.json), knip (the `tests/support` entries derive from that map) and the `testkit-doors-only` rule in [dependency-cruiser](../../.dependency-cruiser.ts) |
| A production export only tests import fails the build; a Spine-Testing §9 import of a constant, limit, id, error class or pure rule that production executes reads it from its owning file | `pnpm knip:prod`, which credits in-file production use, and the `TEST_CONSTANT_HOMES` list in [dependency-cruiser](../../.dependency-cruiser.ts), which names each owning file a suite may read past its door |
| A server suite runs production only through its mirror's door, the primitives and the composed root; another door's types stay legal | The `tests-server-mirror-own-module`, `tests-server-mirror-own-tier`, `tests-server-front-doors-only` and `tests-server-type-contracts-own-internals` rules in [dependency-cruiser](../../.dependency-cruiser.ts); its `SERVER_TEST_REACHES` list names each constant a suite imports from another module, with the reason |
| A client, inference, kit, contracts or db suite runs production only from its package's cake and through exported doors; a client feature suite or story runs only its own feature; another door's types stay legal | The `tests-<package>-mirror-cake`, `tests-<package>-front-doors-only` and `tests-<package>-type-contracts-own-internals` rules, plus `tests-client-mirror-own-feature`, `tests-client-mirror-own-tier` and `tests-client-type-contracts-tier-doors`, in [dependency-cruiser](../../.dependency-cruiser.ts); its `PACKAGE_TEST_REACHES` list names each file a suite reaches that no door admits, with the reason |
| A test database has one owner: `freshDb`, `freshHeldDb`, `freshCountedDb`, `ownDb` and `ownFileDb` return a disposable, written `using` or passed to a stack's `.use(...)`; a raw `createDb` is the argument of `ownDb` or `ownFileDb` | `OwnedDb` and `OwnedFileDb` in [node/db.ts](node/db.ts), Biome `useDisposables` on a declaration, and `OWNED_DB_RESTRICTIONS` in [eslint.config.ts](../../eslint.config.ts) on every other form, including a member call such as `kit.freshDb()`. A suite on the database client, the database owners and `db-holder.ts` open their handles by hand |
| A reply plan has one owner, a reply left unused or asked for beyond the end fails at disposal, and the plan is declared above every `await using` in its block | `finiteReplies` in [iso/finite-replies.ts](iso/finite-replies.ts), and `OWNED_DB_RESTRICTIONS` on a plan with no `using` or `.use(...)` and on a plan declared after an `await using` |
| A root has one owner: a shared root helper is written `using`, passed to `.use(...)`, returned, or assigned in a `beforeAll` or `beforeEach` its `afterAll` or `afterEach` disposes | `OWNED_DB_RESTRICTIONS`, which matches `OWNED_ROOT_ACQUISITIONS` by name and refuses `expect(createServerHarness()).resolves`. A `Db` member hides a root from `useDisposables`, so a file-local alias stays a review check. The rules reach Node tests, component tests, end-to-end specs and support through one `TEST_SYNTAX` list |
| A run leaves no temp folder or Chromium profile behind, even when killed | The run-owned temp root in [run-temp-root.ts](../../tooling/src/floor/process/run-temp-root.ts), installed as a globalSetup in [vitest.config.ts](../../vitest.config.ts) and the Playwright configs; a case that makes its own folder owns it with `ownedTempDir` from [temp-dir.ts](node/temp-dir.ts) |
| Helper-world import direction | Compiler programs and the world rules in [dependency-cruiser](../../.dependency-cruiser.ts) |
| Tests outside the persistence tier write rows only through verbs, root seeds and the sanctioned historic states | The `orb/no-direct-row-writes` rule in [eslint.config.ts](../../eslint.config.ts) judges each call site |
| Tests outside the persistence tier read only through production read verbs; a case whose subject is storage lives in the persistence tier | The `orb/no-direct-row-reads` rule in [eslint.config.ts](../../eslint.config.ts) judges each query builder, raw read and `db.query` access; inside `tests/support` only the files in its `ROW_READ_HOMES` list may read |
| No door seed or helper reads a row and hands it to a verb suite | Inside `tests/support` the `testkit-rows-closed-importers` rule in [dependency-cruiser](../../.dependency-cruiser.ts) admits only its `ROWS_IMPORTERS` list to the rows tier |
| A helper under a `persistence/` directory serves only its own tier | The `testkit-persistence-helpers-own-tier` rule in [dependency-cruiser](../../.dependency-cruiser.ts) |
| Neither the e2e nor the CT runner loads the server env module, so the operator `.env` stays out of the runners, their workers and their webServers; testkit reads env functions from `@orb/server/foundation/env/record` | The `playwright-runner-no-env-loader` and `testkit-no-env-loader` rules in [dependency-cruiser](../../.dependency-cruiser.ts) on each file's own imports, and [the runner cases](../e2e/support/runner-env.int.test.ts), which collect each runner and load its global setup and reporters under a canary `.env`, for the reach through doors |
| Integration files share one module registry and never read the environment at import | `isolate: false` and the `setupFiles` warm on the integration project in [vitest.config.ts](../../vitest.config.ts); the harness seams in [node/server.ts](node/server.ts) |
| A test never stubs or writes the process environment (`vi.stubEnv`, `process.env` writes); it uses a harness seam or the subject's own parameter | The `TEST_ENVIRONMENT_RESTRICTIONS` syntax rules in [eslint.config.ts](../../eslint.config.ts); `tests/tooling` is outside their configured scope |
| A root's env knob is a key in its own parsed record, refused where production refuses it | `createServerHarness({ env })` and `createTestEnv` ([node/env.ts](node/env.ts)), both through the production `parseEnv` |
| Every env schema key and machine fact has one row saying how a root reaches it, and `env` takes only raw rows | `ENV_SEAMS` is a `Record` over the schema's `EnvKey` and the parse's `HostFacts` in [node/env-seams.ts](node/env-seams.ts); [the class cases](node/env-seams.int.test.ts) and [type cases](node/env-seams.test-d.ts) |
| Story props and updated props | Explicit native `mount<typeof Story>` and [compiler assertions](browser/gallery.dom.test-d.ts) |
| Ordinary CT authoring uses typed mounts, browser JSX and type-only story imports | Native ESLint syntax restrictions in [eslint.config.ts](../../eslint.config.ts) |
| Inline callback props stay out of Node mount calls | The same ESLint restrictions; aliases and arbitrary dataflow remain review responsibilities |
| Recognized internal-module mocks and replacement service constructors are refused | Existing ESLint syntax and import restrictions |
| A test never calls `vi.mock` or `vi.doMock`; an external edge is scripted through an injected seam on the production options | `EXTERNAL_MODULE_MOCK_RESTRICTION` in [eslint.config.ts](../../eslint.config.ts); `tests/tooling` is outside its configured scope |
| Tooling tests use scratch files or an explicit filesystem dependency, not filesystem module replacement | `FILESYSTEM_MODULE_MOCK_RESTRICTION` in [eslint.config.ts](../../eslint.config.ts) refuses direct, dot and literal-computed `mock`/`doMock` calls with literal or import-expression `fs`, `node:fs`, `fs/promises` or `node:fs/promises` arguments; aliases and variable-derived names remain review responsibilities |
| A route map answers the request it receives, whether written in the call, bound to a variable, spread in or typed as `TrpcRoutes`: no fixed value for a procedure that takes input, and no `trpcError` on every path; a header directive with a reason admits a suite whose subject is the route helper | The `orb/ct-responder-reads-input` rule, which reads the route types in [route-trpc.ts](node/route-trpc.ts), in [eslint.config.ts](../../eslint.config.ts) |
| Captured playback refuses raw, spread, cloned, cross-path and cross-viewer records; its binding cannot be mutated | The private admission/mint importer rules in [dependency-cruiser](../../.dependency-cruiser.ts), nominal capture types and runtime custody in [corpus-playback.ts](iso/corpus-playback.ts), and [the real loader/root controls](node/corpus-read-responder.int.test.ts) |
| A test reads an appearance channel name from the manifest, never spells `data-appearance-*` or `--appearance-*` | The `orb/no-hand-typed-appearance-channel` rule; the message points at `APPEARANCE_CHANNEL_ROWS` and `APP_REDUCED_MOTION_ATTRIBUTE` |
| An exported story mounts `CtIsolation` or `CtClientProviders` at its root | The `orb/ct-story-root-composition` rule on `tests/ui` and `tests/client` stories |
| A story outside the app shell's own tests builds no `shell-*` class and no shell-owned `data-slot` | The `orb/no-hand-built-shell-dom` rule; the slot list derives from the app shell's own sources |
| A tier suite below the features and a feature suite import no other feature's test files; a shared helper goes through a `tests/support` door | The `tests-client-tiers-no-feature-tests` and `tests-client-features-own-test-helpers` rules in [dependency-cruiser](../../.dependency-cruiser.ts) |
| A CT or e2e `getByRole` name, `getByLabel`, `getByText` or `toHaveAccessibleName` value, including a local constant, is not a label a production `.ts` module exports; the finding names the module | The `orb/no-hand-copied-label` rule, indexed from the label-named exports of `packages/*/src/**/*.ts`; a constant outranks a table field, and a string several same-rank exports hold is not judged |
| A CT or e2e case with an absence assertion also holds a positive control: an `expect` that is not an absence, or a call to a helper named `expect*` or `assert*` | The `orb/ct-negative-only-case` rule; an absence is `.not` on a locator matcher, `toBeHidden`, `toBeEmpty`, `toBeNull`, `toBeUndefined`, `toBe(null)`, `toBeFalsy`, or a `0` or `[]` target for `toHaveCount`, `toHaveLength`, `toEqual` and `toStrictEqual`; an assertion in a function the case never references does not count |
| A CT names the toast it expects with `noticeToast`, over the copy the production mapper computes, never a first alert | `FIRST_ALERT_RESTRICTION` in [eslint.config.ts](../../eslint.config.ts) |
| A contrast read over wallpaper art takes a `PaintedArt` that only `paintedArt` returns: it waits for the layer's image to decode and paint, and reads the art pixel apart from the page beneath it | The `PaintedArt` parameter of `landedMutedContrast` in [over-art-contrast.ts](browser/over-art-contrast.ts) |
| A CT or e2e spec holds no timer: a fixed wait is a rendered witness, or `absenceWindow` from `@orb/testkit/ct` with a positive control | `PAGE_SLEEP_RESTRICTION` in [eslint.config.ts](../../eslint.config.ts), which judges a `setTimeout` call or import and leaves the `test.setTimeout` case budget alone |
| A truth assertion holds no `\|\|`: it asserts the value, a set of outcomes or a bound | The same `orb/ct-negative-only-case` rule, which runs on every test file with `{ absence: false }` outside the CT and e2e layers |
| A product test reads a design token through `TOKENS[...].cssVar` and a media condition through `MEDIA_QUERIES`; stylesheet text a parser takes as input, a Tailwind class and a name production does not hold stay literal | The `orb/no-hand-typed-css-token` rule, indexed from `@orb/ui/tokens`; `tests/tooling` is outside its scope because a tool's literal is that tool's input |
| A refusal names its reason: a production error class, `toThrowTRPCError`, `toMatchObject({ code })` or a message pattern, never a bare `toThrow()`, `toThrow(Error)`, a match-all expectation, the `DomainOperationError` base alone, or `rejects.toBeDefined()` | The `orb/no-bare-throw-assertion` rule |
| A test mints ids through a seed: `ids.typeId`, `root.idSource.typeId` or a `mintTypeId` generator | The `orb/no-unseeded-type-id` rule |
| A test reads no wall clock and no ambient randomness: no `Date.now`, `Date()`, bare `new Date()` or `Math.random`, each also through `globalThis`, and no `node:crypto` randomness outside the `TEST_SECRET_HOMES` files. A wait polls a lifecycle signal with `expect.poll` or `vi.waitFor`, and a duration reads `performance.now()` | `TEST_DETERMINISM_SYNTAX` in [eslint.config.ts](../../eslint.config.ts), composed into every test class through `TEST_SYNTAX` and into the `tests/tooling` block; planted cases in [eslint-package-syntax.test.ts](../tooling/eslint-package-syntax.test.ts) and [eslint-test-randomness.test.ts](../tooling/eslint-test-randomness.test.ts) |
| An equality's expected value does not come from the production call the subject runs. A round trip of the expected binding, an equivalence whose case also pins the call's output with a stated value or a `.not` comparison, and a schema `parse` over two real reads stay legal | The `orb/no-subject-derived-expected` rule; planted cases in [eslint-test-expected.test.ts](../tooling/eslint-test-expected.test.ts) |
| A case asserts something other than a literal: a case whose every assertion's subject is a literal, a no-expression template or `undefined` cannot fail. A snapshot of a literal runs the serializer and counts | The `orb/ct-negative-only-case` rule with `{ literal: true }`, on every test file; planted cases in [eslint-test-expected.test.ts](../tooling/eslint-test-expected.test.ts) |
| A case table a `.filter()` produced registers through `forEachNonEmpty`, in `test.for`, `test.each` or a registering `for...of` | The `orb/no-filtered-case-table` rule, which follows a `const` that holds the filter |
| A test never spreads a corpus capture; a new request goes through `serveCorpusProcedures` or `captureCorpusRead` | The `orb/no-spread-corpus-capture` rule, which follows a `const` that holds the capture |
| A test spells no label function result, copy module string, error code, route or env key a production `.ts` module exports | The `orb/no-hand-copied-label` rule at scope `all`, which also indexes label-producing functions, zero-import `*-copy.ts` and `*-names.ts` modules, `*_CODES` objects, `*_ROUTES` objects and `*_ENV` or `*_KEY` constants. The repository config runs it at scope `all` over every test, except two suites that pin a wire spelling |
| A list a test walks as its cases (a loop, a case table, `forEach`, `map` or `flatMap` outside JSX) does not restate an exported production string tuple, and a walked part of one names the tuple's member type | The `orb/no-restated-roster` rule, indexed from every exported string tuple of `packages/*/src`; planted cases in [eslint-test-authoring.test.ts](../tooling/eslint-test-authoring.test.ts). A list passed as one input or expected as one output is not judged, and neither is an object's key set: key a `Record` by the union so a missing member fails the typecheck |
| A live design-audit proof that says a rule was silent names why, and the run's report must agree | `AuditRuleProof` in [node/ui-audit-relational.ts](node/ui-audit-relational.ts) requires a disposition, and `auditRuleTest` in [node/tool-fixtures.ts](node/tool-fixtures.ts) reads each one through `expectPopulation` from the report its case must return. A judged claim beside an excluded subject holds only when the same case declares that exclusion |
| Unknown stories and render failures do not become successful empty mounts | [Gallery runtime regressions](browser/gallery.ct.tsx) |
| Cold failures remain failures | Native runner configuration and first-navigation regression checks; no automatic warm-up navigation or test retries |

Explicit story types do not type-check the story ID string. Unknown IDs fail at runtime. Do not describe syntax checks as complete semantic proof.

## Keep user-facing names in zero-import modules

A name a user reads, and a name a test locates a control by, lives in a zero-import `.ts` module that production renders from. Name the module `<feature>-copy.ts` or `<feature>-names.ts`. A function that builds a name from state (`contextToggleLabel`, `renameChatButtonName`) lives beside the constants it uses and ends in `Label`, `Name` or `Title`. A component module holds no name a test needs, because a Node-side spec and a Playwright config cannot import a `.tsx` file. The same holds for an error code object, a route object and an env key: one zero-import home, read by production and by the test.

A spec imports the name or calls the function; it never types the result. Add the module to `TEST_CONSTANT_HOMES` in [dependency-cruiser](../../.dependency-cruiser.ts) when a suite reads it past its door.

## Sanctioned historic states

The row-write lint judges call sites, so a state the product can no longer produce has one enumerated home in `node/factories/`. Each home cites the ruling or migration that makes the state real. Add a home here only with that citation.

| Home | State | Why it is real |
| - | - | - |
| `damageOwnerRow` | an owner row below `owner`, or disabled | D135 and D218 rule that every Principal path reads it and fails closed |
| `plantLegacyZeroCanon` | imported canon numbered from seq 0 | launched databases held it until migration `0005_renumber-imported-canon` |
| `plantLegacyCheckpoint` | a checkpoint pinned to a turn snapshot, or to a hand copy stamped at the tail | v0.1.0 to v0.2.0 shipped the first and v0.3.x the second; launched databases held both until migration `0006_bookmark-checkpoint-snapshots` |
| `plantForeignRoomBackground`, `plantForeignCardBackground`, `plantForeignSettingsValue`, `plantForeignSettingsBytes` | a stored reference another build wrote | a database shared across versions holds kinds and encodings this build never writes |
| `plantForeignCatalogSnapshot` | a catalog snapshot under a key this build no longer reads | a build before a key change wrote it, and a database carried across the update keeps it (`DETECT_SEGMENT` in `packages/inference/src/contract/catalog-keys.ts`) |
| `plantReasonlessUnpricedLeg`, `plantReasonlessUnpricedVariant` | an unpriced call's leg, or an unpriced reply's own cost, stored with no reason | every build from v0.1.0 until unpriced reasons were kept wrote them, and the readers heal them to `unstated` |
| `plantFactlessEmbedGenerations` | an embedding generation that recorded no space facts | migration `0062_embed-space-facts` added the column nullable with no backfill, so every generation minted before it holds none |
| `plantPreEstimatedFlagRetiredSpend` | a retired spend row that holds the `estimated` column's default | migration `0049_stats-estimated-cost` added the column `DEFAULT false NOT NULL` with no backfill, so a room that left scope before it holds `false` beside variants that were estimated |
| `plantPreEstimatedShareRollups` | the owner's four rollup grains with no record of the estimated share (`estimated_cost_usd` NULL) | migration `0049_stats-estimated-cost` added the column `DEFAULT 0 NOT NULL`, so a rollup written before it holds a zero beside spend a route's price estimated; the migration after it makes the column nullable and sets every existing row to NULL |
| `plantPreRouteUsageLegs` | a reply's usage legs and their observation rows with a wire and no route | every build before legs named their route stored that shape; nothing backfills a route, because a built-in route's path and features live in code |
| `plantLeglessReplyCost` | a reply with no usage legs, only its own cost columns | replies generated before usage legs were recorded (`e255d17b5a`) keep that shape, and the stats readers fall back to it |
| `plantMemberOperatorSchedule`, `plantMemberOperatorRun` | a member who holds a bare `import-st` schedule or run, which reads the operator tree | builds before D340 stored them, and launched databases still hold them |

## A suite on an older schema

Two helpers in [node/db.ts](node/db.ts) build a database from before a migration. Pick by what the suite runs on it.

| The suite | Use | Why |
| - | - | - |
| runs SQL and row builders only, then the migration | `migrationsBefore(tag, chainDir?)` | the chain stops before `tag`, so the database is the one that migration shipped against |
| boots the composed root or calls a service before the migration | `migrationsHolding(tag)` | services read today's schema; a chain cut before `tag` also lacks every later migration, so the suite breaks when the next migration adds a table the boot reads |

`migrationsBefore` and `migrationsBeforeLatest` cut the main chain unless you pass `chainDir`; the buddy database is its own file with its own chain (D363), so a buddy tag needs `migrationsBefore(tag, SHIPPED_BUDDY_MIGRATIONS)`.

`migrationsHolding` applies `tag` after the later migrations. Use it only while no later migration touches the tables `tag` rewrites; otherwise the suite belongs in `tests/db/schema/` on rows alone.

A suite that boots the root over a chain from `migrationsBefore` is a defect. Its next failure comes from an unrelated migration that adds a table or column the boot reads. A migration suite in `tests/db/schema/` stays on SQL and row builders.

## The persistence tier

A suite under `tests/db/` or a `persistence/` directory reads and writes rows directly through `@orb/testkit/node/rows`. That is the only rule the tier relaxes. Every other rule in this guide holds there.

- Pick the tier by the subject. A case whose subject a production read shows belongs beside its domain, not in the tier.
- A suite that needs services boots the production root with `createServerHarness` and owns it with `using`. A suite that needs a plugin child installs the guest through `installGuest` from `@orb/testkit/node/composed`, which runs the owner's consent verbs on that root.
- The root and the child are the cost of the case. Time such a case alone. Tag it `slow` from `tooling/src/floor/testing/test-tags.ts` when the runtime is proven. Never raise its timeout.
- A helper under `persistence/` serves only its own tier. A state other suites need has one sanctioned home in `node/factories/`.

## What review must establish

- The selected behavior matters and belongs at this layer.
- The case reaches production rather than a copied implementation or fabricated collaborator.
- Assertions catch the stated defect instead of confirming only fixture data or an array length.
- A refusal or absence assertion has a valid positive control or completed operation.
- Owned processes, routes, requests and browser resources are released, including after failure.
- Reference cases have supported dispositions; unresolved cases remain explicit.

Reviewers compare selected original cases with the maintained assertions, not only the new diff. Follow the plan's [implementation and review briefs](../../docs/plans/test-foundation/design.md#implementation-and-review-briefs).

## Run and report

Use `pnpm test <paths>`, `pnpm test:ct <paths>` or the relevant native E2E command. Run tooling CTs with `pnpm test:ct:tools <paths>`, which selects the `tooling` project in `playwright-ct.config.ts`.

Run affected compiler programs, lint and dependency checks. Reuse matching completed results; do not repeat unchanged checks merely for confidence.

Read the completed output. A timeout, tool error or failed cold start supplies no passing verdict. Preserve first-failure artifacts and fix the cause. Do not raise limits, weaken assertions, suppress real findings or rerun warm to claim success.

Report the covered behavior, checks, remaining gaps and limitations. For each new test, name the production entry it runs, the layer and why, and the defect that turned it red. Passing a selected batch does not complete the wider restoration plan.

## Run the mutation targets by hand

`pnpm test:mutation:targets` runs `pnpm test:mutation` over each file in `tooling/src/mutation-run/lib/targets.ts`, one at a time. The list holds the files the change history keeps ranking as defect-prone. Run it by hand only; no test script, hook or CI job runs it.

- Run one target: `pnpm test:mutation:targets <path-part>`. Every target whose path contains the part runs.
- Print the targets and the tests each runs against: `pnpm test:mutation:targets --list`.
- Print what the history ranks and the list lacks, and listed files that no longer rank: `pnpm test:mutation:targets --candidates`.
- Add a target with one row: the file and a short reason. Name `tests` only when the lookup misses the tests that reach the file. The lookup takes the mirror directory, every test whose header says `@subject <file>`, and, when both are empty, tests that import the file.
- The command refuses a missing or non-source file, and a file no test reaches, by name before any run.

Each target's Stryker report lands in `reports/mutation/targets/`, named after its file. The table of every target that finished lands in `reports/mutation/targets/summary.txt`. A stop signal ends the current run and prints the table for the targets that finished.
