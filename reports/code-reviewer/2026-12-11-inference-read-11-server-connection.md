# Inference read 11: the server's link to inference

Main at `d907c32e1e`. Scope: every file under `packages/server/src/domain/connection/`; `entry/compose/services.ts`, `chat.ts`, `imagery.ts` and `search-discovery.ts`; `transport/rate-limit.ts`; `foundation/observability/structured-retry.ts`, `contract/wire-capture.ts`, `contract/debug.ts`, `debug/wire-capture.ts` and `debug/routes.ts` (read the inference-touching regions in full: the header, 200-310, 460-530); `infra/storage/user-runtime-dir.ts` and `contract.ts`. Also read: `entry/boot/seed-local-light.ts`, `infra/network/ip-ranges.ts`, `domain/credentials/verbs/record-probe-outcome.ts`, and the law the brief lists.

## Verdict: NOT YET

Two P2s, both reproduced through the composed root:

- A key check revokes the key of a user's own offline server when its URL names the host by a name or an IPv6 literal.
- An embedder row edited while its background switch is off moves the owner's space and queues no rebuild.

The rest is P3. The door itself holds:

- The server reads inference only through `@orb/inference`.
- Every id-taking verb pre-gates ownership with the collapsed refusal.
- No provider, wire or model is compared by name.
- The runtime is built once, at one composition root, with every required port wired.

Not re-reported, already filed by read 5: S1 (`listBindings` fails whole on a dtype refusal) and L2 (`ConnectionNotFoundError` restates the runtime's template).

## Findings

### P2-1: a key check strikes and revokes the key of an offline LAN server named by host name or IPv6 literal

`packages/server/src/domain/connection/verbs/diagnostics.ts:32-42` (`isLocalEndpoint`) decides "loopback or LAN" from the URL text. It compares `hostname` with `"localhost"`, or passes it to `isPrivateOrLoopback`, which parses only an IP literal. Two cases fall through:

- **A host name.** Examples: `http://gpu-box.lan:8000`, or a compose service such as `http://vllm:8000`. The name is never resolved, although the admission step two lines of the write path earlier resolves the same name to a private address (`ctx.endpointAdmission`, egress `resolvedEndpointAdmission`).
- **An IPv6 literal.** `new URL("http://[::1]:p").hostname` keeps the brackets. `parseIp("[::1]")` is null. The egress says so in its own comment (`packages/server/src/infra/network/egress.ts:101-105`).

Either case reaches `recordProbeOutcome` with `localEndpoint: false`, so an offline box counts toward `HEALTH_STRIKE_LIMIT`. The contract (`packages/contracts/src/credentials/index.ts:40-43`) states the owner ruling: an offline loopback or LAN box "must not feed the auto-revoke strike counter".

- **Producer.** A user's `auth: endpoint` connection with a saved key, at a named or IPv6 LAN host the owner admitted, while that box is down. The user presses the pane's key check (`connection.probe`, `transport/trpc/routers/connection.ts:215`) three times, more than a minute apart.
- **Reproduced.** Scratch suite through `createServerHarness`. It runs four probes, advancing the clock 120 s between them, then reads `credentials.list`:
  - `http://127.0.0.1:<refused>/v1`: `unreachable` ×4, `revokedReason=null` (control).
  - `http://192.168.1.50:8000/v1` (admitted, dial refused): `unreachable` ×4, `revokedReason=null` (control).
  - `http://gpu-box.lan:8000/v1` (resolver answers `192.168.1.50`, admitted): `unreachable, unreachable, revoked`. The 4th probe throws `DomainNoCredentialError`, and `revokedReason=unreachable`.
  - `http://[::1]:<refused>/v1`: the same as the named host.
- **Effect.** The key is struck and every connection on it reads no credential. After the strike the probe itself throws, so the pane's check cannot clear it. I did not trace the recovery; a key replace presumably clears it.
- **Second home.** The local judgement exists four times:
  - `isLoopbackHost` in `packages/kit/src/allowed-hosts/index.ts:47`, which handles brackets and `.localhost`;
  - `unbracket` in the egress;
  - the bracket regex in `packages/server/src/domain/connection/substrate/admission.ts:63`;
  - this function.

  This one also ignores `TRUSTED_PRIVATE_RANGES`.
- **Fix.** Take the verdict from the address the dial or admission resolved, under the egress's own private ranges. At minimum, unbracket the host and resolve a name before the range check. Board search: no item ("local endpoint strike", "offline box", "isLocalEndpoint"; 3278 is the NanoGPT 5xx case, not this).

### P2-2: an edit to the bound embedder while its background switch is off moves the space and queues no rebuild

`SPACE_PATCH_FIELDS` (`packages/server/src/domain/connection/substrate/embed-space.ts:25`) is `EMBED_SPACE_FIELDS` plus `credentialId`. It exists so that a patch which can change whether a vector task resolves runs in the owner queue and settles. `allowBackground` changes exactly that: resolve re-checks `canFund`, per the connection rule. But it is not in the list. So `createUpdate` (`packages/server/src/domain/connection/verbs/connections.ts:183-184`) writes a background flip unqueued, with no before/after comparison.

Sequence on the row bound to `embed`:

1. Switch background off. The space reads `null`.
2. Change the model. This is queued, but before and after are both `null`, so "losing a space never counts" and nothing syncs.
3. Switch background on. The patch is unqueued and unsettled.

The owner's `embed` now resolves to the new model, and the stored target still names the old generation.

- **Producer.** A user in Settings → Connections who pauses background work on their embedder, edits its model, and resumes.
- **Reproduced.** Scratch suite on the corpus root (`seedCorpusConnections`, `resolveGeneration`), counting the owner's `index`, `databank-reindex` and `memory-backfill` workloads:
  - Control, the model edit alone: 0 → 2 rebuilds queued.
  - Paused, edited, resumed: 0 → 0 rebuilds queued, `embed` resolves `corpus-embed-v2-alternate`, and `embeddings.staleGenerationOwners()` lists the owner. Only the boot scan (`detachStaleSpaceReindex`) repairs it.
- **Fix.** Add `allowBackground` to the space patch fields, for the reason the `credentialId` comment already gives. Lockstep L2 closes the class.

### P3-1: two concurrent first binds of one task fail with a raw insert error

`upsertBinding` (`packages/server/src/domain/connection/persistence/bindings.ts:76-88`) reads, then inserts. A non-vector bind runs outside the owner queue (`verbs/bindings.ts:159-161`), so two first binds of one task interleave, and the second insert hits the per-arm unique index.

Reproduced: `Promise.allSettled` of two `setBinding({task: "chat"})` calls on a fresh owner gives `["ok", "Failed query: insert into \"connection_bindings\" … params: connection_binding_…"]`.

The file header (lines 1-3) and the function's TSDoc (74-75) say the partial unique "is the conflict target". No `onConflict` exists, so both comments are stale.

Fix: an `onConflictDoUpdate` per arm, targeting the partial index, or queue every bind.

### P3-2: `ConnectionService.resolve` drops the runtime's task generic, so six callers cast

`InferenceRuntime.resolve` is `<T extends Task>(args: ResolveArgs<T>) => Promise<ResolveOutcome<T>>` (`packages/inference/src/contract/api.ts:74`). The door re-types it non-generic (`packages/server/src/domain/connection/contract/service.ts:149`). `createResolve` returns `ctx.runtime.resolve` unchanged (`verbs/resolve.ts:35-37`).

Every caller that needs the task's `Resolved` writes `as Resolved<…>`. The six cast sites:

- `entry/compose/services.ts:1632`
- `domain/imagery/verbs/image-provider-ops.ts:47`
- `domain/chat/verbs/runtime-inference.ts:85`
- `domain/rpg/tools/rounds/populate.ts:90`
- `domain/rpg/tools/rounds/resync.ts:275`
- `domain/rpg/tools/rounds/round-connection.ts:68`

This is a type escape with one cause. Fix: type the member as `InferenceRuntime["resolve"]`.

### P3-3: the undo arms of the space-moving writes have no test

`restoreOwnedConnectionIf` (`persistence/connections.ts:94-109`) and `restoreBindingIf` (`persistence/bindings.ts:58-67`) are the compare-and-set undo the connection rule requires. Searching `tests/` for either symbol, "undo" or "newer write" in the connection and embeddings suites finds no case that does either of these:

- reads the row or binding back after a refused write;
- proves that a newer write landing during the probe survives the undo.

`tests/server/domain/embeddings/verbs/width-probe-failure.int.test.ts` asserts the refusal code and the log only. This belongs to the plan that owns connection tests.

### P3-4: stale comments

- `packages/server/src/foundation/observability/debug/wire-capture.ts:16-28` and `:41`. The header describes three things this tree no longer holds:
  - a "custom-byo runner";
  - an OpenRouter SDK `$outboundSchema` re-parse;
  - "the five per-surface `captureWire` sinks".

  `rg 'custom-byo|outboundSchema' packages/inference/src` finds 0. The positive control, `captureWire`, hits 9 files.
- `packages/server/src/transport/rate-limit.ts:6-7`. A history line ("was DELETED with D17's … clause") cites `@orb/inference §14 F11`, which resolves to nothing. This file is a substring match for `@orb/inference` and has no import of it.
- `packages/server/src/domain/connection/substrate/embed-space.ts:30-33`. Two stacked TSDoc blocks; the first is orphaned.
- `packages/server/src/domain/connection/verbs/resolve.ts:146-154`. History ("It USED TO answer … caught by the transport cross-tenant sweep") and house slang ("OWNER BELT"), against `.claude/rules/comments.md` "No history".
- `packages/server/src/infra/storage/user-runtime-dir.ts:3-4`. "the pipe the old env firewall existed to close".
- The `bindings.ts` persistence header, under P3-1.

### P3-5: an empty re-export carries nothing

`packages/server/src/domain/connection/index.ts:18` is `export {} from "./substrate/resolved-view.ts";`. It was left by `8548aac2dd` when the binding was trimmed, to keep "ordered runtime requests". `resolved-view.ts` is a pure function with no side effect, so the evaluation request does nothing.

The same shape appears at:

- `packages/server/src/domain/discovery/index.ts:28,29,36,37,38`
- `packages/server/src/domain/settings/index.ts:17`

No ADR or comment cites the reason. Flag for deletion, after a check of each target for side effects.

### P3-6: compose holds the buddy role standing rule

`packages/server/src/entry/compose/services.ts:876-885` decides `BuddyRoleStanding` in four branches: the instance switch, the agent principal, and the enabled read. Core-0 §3 says `entry/` "owns no logic". The rule belongs behind a buddy or sessions op that compose only binds.

## Lockstep hazards

Each hazard has a fix kind:

- (a) a type change that makes `tsc` refuse the drift;
- (b) an existing rule extended;
- (c) a new rule;
- (d) a test only.

The umbrella is 3748.

| # | Side A | Side B | What drifts and breaks | Fix |
| - | - | - | - | - |
| L1 | `VECTOR_SCOPES` `packages/contracts/src/embeddings/index.ts:51` | `embedSpaceChangePreviewSchema.stored` `packages/contracts/src/inference/embed-space-change-preview.ts:10`; the `stored` literal and the `embedCalls` sum in `packages/server/src/domain/connection/verbs/preview-embed-space-change.ts:158-170` | A fifth scope compiles. The preview omits its count, and `embedCalls` under-reports the rebuild the user confirms. | (a) Build the schema's object from `VECTOR_SCOPES` behind a mapped type; build `stored` with `Object.fromEntries(VECTOR_SCOPES.map(…))` typed `Record<VectorScope, number>`; sum over the tuple. |
| L2 | `SPACE_PATCH_FIELDS` `substrate/embed-space.ts:25` and `EMBED_SPACE_FIELDS` `packages/contracts/src/inference/capability/embedding.ts:167` | `ConnectionFields` `contract/params.ts:66-79` | A new writable column that changes vector resolution is written unqueued and unsettled. This is P2-2's cause. | (a) A total `const SPACE_EFFECT = {…} as const satisfies Record<keyof ConnectionFields, "space" \| "inert">`, with `SPACE_PATCH_FIELDS` derived from it, so a new field fails `tsc` until it is classified. |
| L3 | `ConnectionFields` `contract/params.ts:66-79` | `namedIdentityColumns` and the `validatedPatch` return `substrate/connection-patch.ts:149-195`; the create row `verbs/connections.ts:119-134` | A new optional field compiles and is silently never written by `update`. A nullable column with a default is never written by `create`. | (a) A total per-key table `satisfies Record<keyof ConnectionFields, …>` that produces the patch columns. |
| L4 | `InferenceRuntime.resolve` generic `packages/inference/src/contract/api.ts:74` | `ConnectionService.resolve` `contract/service.ts:149` plus the six casts in P3-2 | A cast stays green when the task and the asserted `Resolved<T>` disagree. | (a) Type the door member as `InferenceRuntime["resolve"]` and delete the casts. (c) also: refuse `as Resolved<` with `@typescript-eslint/consistent-type-assertions` scoped to that type, or an `orb/` rule matching `TSAsExpression` whose type is `Resolved<…>`. |
| L5 | `WireCapture` (`@orb/contracts/debug`), `WireOutcome` `foundation/observability/contract/wire-capture.ts:367`, `ChatRunnerEvent` (`@orb/inference`) | `wireCaptureRow` `foundation/observability/debug/wire-capture.ts:117-131`; `outcomeRow` and `runnerEventRow` `foundation/observability/debug/routes.ts:217-296` | Each comment says a new field "must be added here". `tsc` refuses only a required one; a new optional field never reaches `/api/_debug`. | (a) A key table `satisfies { readonly [K in keyof Required<T>]-?: true }` beside each projection, iterated to build the row. |
| L6 | `isLoopbackHost` `packages/kit/src/allowed-hosts/index.ts:23,47`; `unbracket` `infra/network/egress.ts:101-105` | `isLocalEndpoint` `domain/connection/verbs/diagnostics.ts:19,32-42`; `domain/connection/substrate/admission.ts:17,63`; `foundation/env/bind.ts:67,107`; `infra/network/tls-terminator.ts:76`; `domain/share/certificate/certificate-refusal.ts:35`; `infra/network/egress.ts:501,511` | Six spellings of "localhost" and four bracket strippers. A reader that forgets one misjudges IPv6 (P2-1). | (a) Export one `unbracket` and the kit loopback read, and import them. (c) also: an `orb/` rule matching `parseIp(`, `isPrivateOrLoopback(` or `isInRanges(` whose argument is a `<x>.hostname` member read not wrapped in the unbracket helper. |
| L7 | `ConnectionCapabilityRead` `contract/results.ts:30-48` | `connectionCapabilityReadSchema` `:58-70`; the field-by-field copy in `createCapabilities` `verbs/resolve.ts:171-183` | The schema-to-interface check (`z.ZodType<ConnectionCapabilityView>`) accepts a missing optional key. A field the runtime read gains is dropped at the copy. | (a) Derive the interface with `z.output<typeof schema>`, and build the copy from the schema's key tuple. |

Enforce now, (a) and (b): L1, L2, L3, L4 (a), L5, L6 (a), L7.

Repeated hazards, which are rule candidates:

- **Field-by-field projection over a shape with optional keys.** L3, L5 (three sites) and L7 here. The compose header also names the class (`services.ts:30-32`), and so does pattern-mining Class 3. Rule candidate: an object literal returned as `T` whose every property is `p.k` of one parameter typed `T` must name every key of `Required<T>`.
- **A hostname judged without unbracketing.** L6, six sites. Rule above.

## Checked and clean

- **Door use.** Every server import of inference is `@orb/inference`. The deep-import pattern `"@orb/inference/` has 0 hits in packages, tests, tooling and scripts. The control `"@orb/contracts/` has many.
- **Runtime construction.** One `createInferenceRuntime` call (`services.ts:762`). `rg` over packages, tests and scripts finds no second root. Every required `InferenceDeps` member is wired, and the optional ones are wired on purpose: `captureWire` on the capture gate, `securityEvent`, `onAuthFailed`, `addSpanEvent`, `imageToPng`. `createConnectionPorts` and `createSessionEntryWriter` are each built once in production.
- **Owner scoping.** `fetchOwnedConnection` gates every id-taking verb: `get`, `capabilities`, `explain`, catalogs, diagnostics, bindings, the preview and `resolveChatTarget`. `fetchConnectionById` is owner-free by the documented design (Tier-3b §10.6). Cross-owner reads are admin-only and return a boolean or a count only: `anyConnectionNamesProvider`, `adminProviderViews`.
- **Key handling.** No verb logs or audits a secret. Audit metadata carries the provider, the model and field names. A draft's raw key goes straight to `runtime.catalogs.models`. `agentCatalog` exposes only a URL's origin. `parseStoredConnection` drops the parser cause on purpose (Biome suppression with its reason).
- **Name comparisons.** None on a provider, wire, api or model in scope. `requiresHubModelId`, `withOwnRoutes` and `connectionApiAllowed` read row facts. The `OPENROUTER` id in `workload-contributions.ts:15` selects the one keyless refresh and branches on nothing.
- **`refreshCatalog`.** Admin-only at the router (`connection.ts:209`).

## Suspicions (not findings)

- `verbs/bindings.ts:145` catches every resolve error and asks `availability`. If `availability` answers `available` where `resolve` threw a non-refusal, the readout shows an unbound row. I found no producer: the corrupt-row and dtype cases throw in both.
- `persistence/catalog-snapshot.ts:10` reads a non-string stored value as absent, so a corrupt snapshot silently re-warms. This looks deliberate ("without interpreting"); I did not probe it.
- The wire-capture spill (`debug/wire-capture.ts:291`) appends prompt bodies with the default file mode. The data directory's own mode probably bounds this; not checked.

## Commands

- Probe worktree: `git worktree add --detach <scratchpad>/r11-wt HEAD`, then `pnpm install --offline --frozen-lockfile` (exit 0).
- `pnpm test tests/server/domain/connection/verbs/zz-r11-probe.int.test.ts`, four runs (exit 1 as designed). Final: v4 loopback and LAN-literal controls pass; the IPv6 and named-host cases revoke; the concurrent bind gives a raw insert error.
- `pnpm test tests/server/domain/connection/verbs/zz-r11-space.int.test.ts`, two runs (exit 1 as designed). Control 0 → 2 rebuilds; paused case 0 → 0; the owner is listed stale.
- Cleanup: `git worktree remove --force`, then `git worktree prune`. Main's `git status --short` is empty.
- `pnpm doc search` for "local endpoint strike", "offline box", "isLocalEndpoint", "probe revoke unreachable", "allowBackground embed", "SPACE_PATCH_FIELDS", "concurrent bind", "upsertBinding", "Resolved cast", "connection resolve generic", "VECTOR_SCOPES", "embed space preview", "wire capture row", "empty re-export" and "custom-byo". No item covers these findings: 3278, 3057 and 1401 are unrelated.

## Not verified

- **Key recovery after P2-1's strike.** The connection probe refuses a revoked key. I did not trace whether a credentials-pane path re-checks it.
- **P2-2's user-visible effect between the move and the next boot.** I did not trace what search and indexing do then; I measured only the missing rebuild and the stale-owner listing.
- **Whole-tree checks.** I did not run `pnpm depcruise`, typecheck or lint; they are the orchestrator's. No product code was edited.
- **Debug routes.** `debug/routes.ts` was read in the inference-touching regions plus the header, not all 693 lines.
- **Services file.** `services.ts` was read in full, but only its inference, connection and credential wiring was judged.
