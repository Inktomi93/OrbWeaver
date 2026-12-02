---
kind: law
status: active
updated: 2026-12-02
---

# Orbweaver — `foundation`: the base tier (env-read · observability · residual config)

`foundation` is the floor of the server cake — **read DOWN-into by every tier, reaches UP to none.** Three concerns: **env** (the single `process.env` reader), **observability** (logger, tracing, the rings, the audit log, and the `/api/_debug` surface — debug is observability, not a domain), and a nearly-empty **config** (constants). The AppSettings **floor-merge** is NOT here — it is the settings domain's `effective-config/` subsystem; foundation owns env READING only (the floor's *source*), never the env⊕DB resolution.

## What this tier owns

- **`env/` — the ONE `process.env` reader (config nature (a): boot / secret / identity).** The `.env` load (`node:util` `parseEnv` + our explicit override merge — override discipline + escape hatches; not `dotenv`, per the node-26 adoption program §3), the zod `envSchema` parse, the `superRefine` boot-fatality per `AUTH_MODE`, the frozen `env` object, and `processEnvSnapshot()` (the raw baseline the agent-sdk credential firewall narrows — the *allowlist policy* is the firewall's, `packages/inference/src/backends/agent-sdk/env.ts`; env only produces the snapshot). The pure parse and the record type live in `env/record/`. The parse takes the machine's container marker, its host name and the secret-file reader as inputs, and the process loader reads them (dep-cruiser `env-record-reads-no-host`). Only the composition root imports the process `env` (dep-cruiser `process-env-composition-root-only`), and every other tier takes the parsed record as a dependency. Nothing else touches `process.env` (the `orb/sole-env-reader` lint rule). Sessions binds an immutable role policy from frozen configuration when composition builds the graph. `env/launch/` is the declared exception to that scope: it captures `NODE_OPTIONS` once at module load, because Node applied the launch value before any module ran and ignores a later write, and the entry's flag guard reads the capture.
- **`packages/server/src/foundation/observability/rings.ts`** — `createObservabilityRings()`, the in-memory rings one composition root owns. The root's logger writes its log ring, its request middleware writes its request ring, its request roots write its trace ring, and its `/api/_debug` routes and bug-report read serve them.
- **`packages/server/src/foundation/observability/logger.ts`** — `createLogger(level, ring)`, which a composition root calls once from its record and its log ring and hands every service as `logger` (logs are METADATA — RP content lives in the DB), the `AsyncLocalStorage` request scope (`runInRequest`/`getLog`/`bindRequestUser`), and `securityEvent` (the one greppable `security:true` audit-trail line).
- **`packages/server/src/foundation/observability/tracing.ts`** — OTel spans (`initTracing`, `span`/`withRequestSpan`/`addSpanEvent`/`setSpanAttrs`), the per-`requestId` trace ring with orphan-bucket eviction (`createTraceRing`, one per composition root), and `wrapDbClient` (the `DbClientWrap` turning every query into a `db.<method>` span). The OTel provider is process-global and fixes its span processors at construction, so one `RingRouter` processor hands each finished span to the ring its request root (`withRequestSpan(traces, …)`) put in the OTel context; a span under no request root is not recorded. This IS the metrics surface — metrics are the per-trace totals + request-ring timing; no separate module unless an external sink is ever wanted (the `RingRouter` is the OTLP-replaceable seam).
- **`packages/server/src/foundation/observability/middleware.ts`** — the per-request Hono middleware: `X-Request-Id` (charset-guarded), request-root span, request-scoped logger, one structured `request` line + ring record. Skips `/api/_debug/*` so introspection doesn't evict real traces.
- **`packages/server/src/foundation/observability/audit.ts`** — `createAuditWiring`, which a composition root calls once: its best-effort `log` (suppress → count → drop), the two co-statement builders and `failures`, that root's suppressed-failure window. Writes the `audit_logs` row; never breaks the primary channel.
- **`packages/server/src/foundation/observability/bug-report-diagnostics.ts`** — the production "Report a bug" read behind the `bugReportDiagnostics` tRPC query. It projects the log ring through the closed grammars in `@orb/contracts/diagnostics` and drops any record that carries a secret literal. Only the owner gets the error census.
- **`observability/debug/`** — the `/api/_debug` surface: the two-tier auth gate (admin-cookie short-circuit → `DEBUG_TOKEN` fallback), the registrar, the structural port `AdminAuthChecker`, and the read-only DB probes (`packages/server/src/foundation/observability/debug/inspect/index.ts` exports them) reading `@orb/db` DOWN (a lower package — no `DbInspector` port needed). The 8-slot domain template does not apply: a foundation read-surface, not a feature.
- **`config/`** — the process constants that are not env. Build identity is not one of them, and is not APP_VERSION: it lives in `version/`, read once at boot and reported on `/healthz`, the boot line and bug reports. That is all — no app-config module, no `layer()`, no `EffectiveAppConfig` resolver.

NOT owned: the AppSettings floor-merge (→ `domain/settings` `effective-config/`; the `EffectiveAppConfig` type → `@orb/contracts/settings`); agent-sdk runtime config, nature (c) (→ the agent-sdk backend); `errorMessage` and other pure primitives (→ `@orb/kit`); the generated boot secrets (→ `infra/crypto`; env only supplies the raw `CREDENTIALS_KEY` and `SESSION_SECRET`, and an unset one is generated into a keyfile beside the db there, because this tier owns no I/O — a missing credentials key must DEGRADE, never crash); the boot/shutdown protocol (→ `packages/server/src/entry/lifecycle.ts`, D5 — invoked once with injected deps, read by entry only, so it fails the read-down-by-all test).

## The defining invariant — foundation reaches UP to NOTHING

Foundation imports only `@orb/kit`, `@orb/contracts`, `@orb/db` (lower packages) and within-tier siblings. A `foundation → domain` or `foundation → infra` import is RED (dep-cruiser `foundation-reaches-up-to-nothing`). An up-stack constant it needs lives in a lower package and is imported DOWN (e.g. `DEFAULT_*_MODEL_ID` in `@orb/contracts/connection`).

Upward pressures resolve by **inversion of control**, never imports:

| Port (declared in foundation) | Impl wired by `entry/` | Why a port |
| - | - | - |
| `AdminAuthChecker.isAdmin(c)` | the auth seam's `debugGateAdmits` verdict, read off the request context | auth resolution is up-stack; it takes the hono `Context` (not headers) and is SYNCHRONOUS ON PURPOSE — the impl must judge the principal the auth middleware ALREADY resolved, since that is the only resolution that saw the raw TCP peer, and a sync signature makes a second, peer-less resolution unwritable. It MUST never throw (a misbehaving seam degrades to deny, never opens the gate) |

The DB probes need no port (`@orb/db` is a lower package). `wrapDbClient` is the mirror case: declared here, *handed to* `createDb` at the composition root (`@orb/db` may not import foundation — cake).

**Boot ordering:** `initTracing()` runs first (idempotent; lazy-boots in tests). `reloadEffectiveConfig(db)` (settings) then warms the config cache **and rebinds the root logger's level** (detailed below, under "Root logger level rebind on settings reload").

## Spine intersections

- **§7.1 identity/auth:** `env` owns the auth *configuration* keys (`AUTH_MODE`/`AUTH_FALLBACK`/`OWNER_*`/the `OIDC_*` set/`SESSION_SECRET`/forward-header trust/`IP_ALLOWLIST`/`EGRESS_FIREWALL`) + the `superRefine` boot-fatality (oidc requires `OIDC_ISSUER`/`OIDC_CLIENT_ID`/`OIDC_CLIENT_SECRET`/`OIDC_REDIRECT_URIS`; local requires nothing, since `LOCAL_INITIAL_PASSWORD` is optional and an unset `SESSION_SECRET` is generated by `infra/crypto`; `packages/server/src/entry/lifecycle.ts` refuses a cookie mode that ends up with no secret; `single-user` binds loopback in every build and refuses a non-loopback bind unless `AUTH_FALLBACK_TRUSTED_PEERS` declares the peer set, `packages/server/src/foundation/env/bind.ts`); identity *resolution* is `domain/sessions` + the entry seam. `securityEvent` is the security trail — one `security:true` line per rejection, deliberately pino-only (the single-operator audit surface is the log stream + ring; a DB security log is intentionally not built). The debug gate is OFF by default (no token + no admin → 404); the query-param token form was removed (it leaked into proxy logs + shell history).
- **§7.2 settings/config:** foundation owns nature (a) READ only. The (a/seed) env→DB-once verb runs in `entry/`+credentials; nature (b) resolution (`layer()`, the cache) is settings'; nature (c) is the agent-sdk backend's; nature (d) generation params are preset's.
- **§7.4 types:** `LOG_LEVELS`/`AUTH_MODES` tuples are imported DOWN from `@orb/contracts`. `SerializedSpan`/`RequestTrace`/`RequestRecord`/`AuditFailureSnapshot` and the debug shapes stay foundation-internal (clients consume the JSON, never the types; a `contracts/observability` mirror is deferred until a client genuinely type-imports them).

## Esoteric / non-obvious details

1. **The `env` `superRefine` boot-fatality.** `AUTH_MODE=oidc` (or `=local`) without its required keys does not warn-and-degrade — it **fails `envSchema.parse` at module load**. Deliberate: a half-configured SSO deploy silently falling back to owner-on-the-public-FQDN would be a security incident. Survives byte-faithfully.

2. **The ONE `process.env` reader discipline.** Sole reader = one parse at the composition root; every tier reads typed keys off the record it is handed. Sessions receives one immutable role policy per graph; login still evaluates current identity-provider groups.

3. **`.env` load with `override:true` + the two escape hatches.** A checked-in dev `.env` wins over a stale shell export — EXCEPT under `VITEST` (deterministic auth env) and `ORB_ENV_NO_OVERRIDE=1` (probe scripts honoring shell vars). Both matter for test determinism and one-off server fires. The parser is `node:util`'s `parseEnv`, not `dotenv`; the override MERGE is ours and explicit, because `process.loadEnvFile()` can only ever fill UNSET keys and so cannot express this direction. Asserted both ways in the env-file-load case, a [restoration register](../plans/restoration-register/design.md) entry.

4. **Audit never breaks the primary channel (suppress → count → drop).** A db failure inside the wiring's best-effort `log` logs at `error`, increments that root's sticky counter, drops; every `ALERT_EVERY`th drop trips a `security:true` `audit_sustained_failure` warn. Window is the root's lifetime.

5. **The in-memory rings ASSUME single-replica.** The log, request, trace and wire-capture rings (`createObservabilityRings`) and the audit failure window (`createAuditWiring`) belong to one composition root. The general guard is `tests/server/foundation/observability/root-isolation.int.test.ts`: two roots in one worker keep their state apart. `orb/no-module-state` catches the syntactic shapes in `packages/server/src` and `packages/inference/src`: a module-scope `let` or `var`, also inside a top-level block; a module binding its own file writes by a mutating method, a member assignment, an update, a `delete`, `Object.assign` or `Reflect.set`; and a module `const` read at load from the clock, the PRNG or a fresh id. It does not see a write through an alias, through a helper the binding is passed to, or from another module. The own-process files `eslint.config.ts` names are exempt. Carry `ASSUMES(single-replica)` (the `orb/assumes-single-replica` lint rule); the rings are the seam to externalize if that's ever reversed.

6. **Root logger level rebind on settings reload.** Pino captures `level` at construction; `reloadEffectiveConfig` (settings) sets the level of the logger its root handed it on every admin write, so an override moves only that root's logger.

7. **The pino multistream per-destination level.** Each `multistream` destination needs its OWN level or pino defaults streams to `info` and silently drops debug lines even when the logger level is `debug`. Both destinations admit every level, so the logger's own level is the one gate; `dedupe:false`. `pino-pretty` is dev-only and a PIPE, never a configured transport — the `ringStream` Writable captures the serialized line on the main thread; a worker-thread transport would double-serialize and starve the ring.

8. **`wrapDbClient` decorates the whole `DbClient`.** It returns a new client that spans `execute`, `batch` and `migrate` and delegates `closed` and `close`, so the driver's private fields stay on the driver. The wrap is injected into `createDb` (cake).

9. **The trace ring's orphan-bucket eviction.** A post-request fire-and-forget span copying a sealed parent's `orb.requestId` would re-create a never-evicting bucket. Guards: `MAX_LIVE_BUCKETS` (2000) drops the oldest in-progress bucket, and the bounded `sealed` set drops late orphans. Seal-time eviction reads the OUTGOING record at `head` first (a prior bug deleted the wrong slot).

10. **The `span()` parent-attr internal cast.** Child spans copy `orb.requestId` via `(parent as { attributes? }).attributes` — an SDK concrete-span property, not public OTel API. If OTel renames it, the child degrades gracefully (lands without the id; traces still record), never throws. Keep the fallback.

11. **The `X-Request-Id` charset guard.** `SAFE_REQUEST_ID` (`/^[A-Za-z0-9_.\-:]{1,128}$/`) caps reuse-from-header so a client can't inject log content or terminal escapes; mismatch → fresh UUID.

12. **RP content NEVER reaches a log line or span attribute.** Logs/spans are METADATA. The pino `redact` paths (top-level + one-level `*.x` wildcards — pino redact is NOT recursive, so `*.apiKey`/`*.ciphertext` are defense-in-depth) and `MAX_ATTR_LEN` (512) truncation enforce it; call sites log `credentialId`/`source`, never plaintext.

## Invariants

1. **`foundation/env` is the ONLY `process.env` reader.** *(`orb/sole-env-reader` lint rule and Biome `noProcessEnv`.)*
2. **Foundation reaches UP to nothing.** *(resolve-time deps + dep-cruiser `foundation-reaches-up-to-nothing`.)*
3. **The `superRefine` boot-fatality holds.** *(test-time.)*
4. **The best-effort audit write never throws to the caller; every `ALERT_EVERY`th drop warns.** *(test-time.)*
5. **RP content never logged; redact + attr truncation hold.** *(lint + test-time.)*
6. **The rings carry `ASSUMES(single-replica)`.** *(`orb/assumes-single-replica` lint rule.)*
7. **The debug surface is OFF by default** — no `DEBUG_TOKEN` + no admin → 404; wrong token → 401; `isAdmin` throwing does NOT open the gate. *(test-time.)*
8. **The floor-merge is NOT in foundation; the foundation↑ seams are structural ports, not imports.** *(resolve-time + review.)*
