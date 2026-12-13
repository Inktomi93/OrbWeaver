// The auth-mode Playwright-project axis — the ONE source of truth for each mode's ports, base URL, DB/assets
// isolation, and seeded credentials. `playwright.config.ts` builds one project + one webServer per entry
// here; `global-setup.ts` seeds each; the specs read the credentials. Kept in the e2e-support tree (not a
// package); selected corpus loading reads validated data and layout only, never an application graph.
//
// WHY a project per mode: the harness must boot the stack in a CHOSEN `AUTH_MODE` to exercise login /
// sessions / cross-user visibility. EVERY mode (single-user included, since 2026-08-01) gets an ISOLATED
// stack — its own DB + assets dir + a distinct port pair (mirrors the dev `pnpm fixture` recipe) —
// so the modes never collide and can run independently. The dev stack on 8788/5173 is untouched (these use
// 87xx/51xx offsets), and every mode carries `E2E_HARNESS=on` so `global-setup.ts`'s target guard
// (target-guard.ts) can PROVE the origin it seeds is a throwaway harness stack.
//
// THE INCIDENT that made single-user isolated: it used to run on the DEV ports with NO `DATABASE_URL`, and
// `reuseExistingServer` locally — so `pnpm e2e` seeded the operator's LIVE dev DB (globalSetup's
// `pinChatConnection` authored a connection row in it and re-pointed their real `chat` Model role).
// `E2E_ALLOW_DEV_TARGET=1` restores exactly that old shape for a deliberate, supervised drive against the
// running dev stack, and waives the guard with it.
//
// AMBIENT-ENV ISOLATION (`ORB_ENV_NO_FILE=1` on every isolated project): a harness stack must see ONLY what
// this file gives it. The weaker `ORB_ENV_NO_OVERRIDE` this replaces flipped only PRECEDENCE — every key the
// harness did NOT set was still filled from the operator's checked-in `.env`, so the suite silently ran
// against their deploy config (`OWNER_HANDLES` redefining the box owner is what reddened e2e-smoke on
// 2026-08-08; `WIRE_CAPTURE`/`RPG_TRACE` leaked the same way). This is the SAME hatch, for the same measured
// reason, that `vitest.config.ts` applies to the node lanes. The `E2E_ALLOW_DEV_TARGET=1` drive deliberately
// omits it — that path WANTS the operator's stack + `.env`, verbatim.
//
// The secrets here are DEV-ONLY deterministic literals (insecure by design — never a real deploy), matching
// the stack tool's dev pins and fixture recipe. `SESSION_SECRET` is ≥32 chars (the local-mode
// superRefine) and `LOCAL_INITIAL_PASSWORD` ≥8 (the owner seed).

import { randomBytes, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { THEME_CHAT_STYLES } from "@orb/contracts/theme";
import { isSecretEnvKey } from "@orb/server/foundation/env/record";
// Never the composed door: importing it loads the operator `.env` into the runner, and every webServer inherits it.
import {
  assertPrivateCorpusNetwork,
  assertPrivateCorpusOutput,
  assertPrivateCorpusOutputArguments,
  loadCorpusFixture,
  PROVIDER_TAPE_RECORD_ENV,
} from "@orb/testkit/node/helpers";
import { DEV_PORTS, E2E_PORT_OFFSET_ENV, e2eRunPorts } from "@orb/tooling/floor/host/ports";
import { exportProcessEnv } from "@orb/tooling/floor/process/process-env";
import { COVERAGE_LAYOUT, coverageDirectory } from "@orb/tooling/floor/testing/coverage-collection";
import { TEST_KIND_DEFINITIONS } from "@orb/tooling/floor/testing/test-kinds";
import type { IssuerTls } from "./oidc-issuer.ts";
import { ensureIssuerTls, issuerCertPath } from "./oidc-issuer.ts";
import type { Target } from "./target-guard.ts";
import { devTargetAllowed } from "./target-guard.ts";

const RUN_TOKEN_ENV = "ORB_E2E_RUN_TOKEN";
/** Only the runner creates disposal authority; workers inherit its native environment. */
export const E2E_RUN_IS_OWNER = process.env["TEST_WORKER_INDEX"] === undefined;
// Random by design: the token names this run's disposable state, so two runs on one box must never share it.
const runToken = E2E_RUN_IS_OWNER ? `${String(process.pid)}-${randomUUID()}` : process.env[RUN_TOKEN_ENV];
if (runToken === undefined || !/^[1-9]\d*-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(runToken)) {
  throw new Error("An E2E worker requires its runner's generated run token");
}
if (E2E_RUN_IS_OWNER) {
  exportProcessEnv(RUN_TOKEN_ENV, runToken);
}
/** This run's token: the runner and every worker it starts read the same value. */
export const E2E_RUN_TOKEN = runToken;
const rawPortOffset = process.env[E2E_PORT_OFFSET_ENV];
if (rawPortOffset !== undefined && !/^\d+$/u.test(rawPortOffset)) {
  throw new Error(`${E2E_PORT_OFFSET_ENV} must be a non-negative integer, got ${JSON.stringify(rawPortOffset)}`);
}
/** Every port this run binds: the registry's base rows shifted together by `E2E_PORT_OFFSET`, so a second run on the box does not collide. */
export const E2E_RUN_PORTS = e2eRunPorts(rawPortOffset === undefined ? 0 : Number(rawPortOffset));
const CHECKOUT_ROOT = resolve(import.meta.dirname, "..", "..", "..");
/** Disposable state belongs to one runner, never to a fixed port or auth mode. */
export const E2E_RUN_ROOT = join(CHECKOUT_ROOT, ".cache", "e2e", "runs", runToken);
/** The one built client every mode's server serves (`CLIENT_DIST_DIR`); the config builds it once per run. */
export const E2E_CLIENT_DIR = join(E2E_RUN_ROOT, "client");

/** One auth-mode project's boot + seed contract. `webServerEnv` is the exact env its `pnpm stack up-fg`
 *  webServer boots with; `baseUrl` is the origin the specs drive (the server, which serves the built client;
 *  the operator's vite only under the dev-target drive); `backendUrl` is the Hono origin the seed hits. */
export interface ModeProject extends Target {
  /** Which specs run under THIS project (Playwright per-project `testMatch`). Each mode owns a distinct set so
   *  a full `pnpm e2e` never runs a single-user spec under `local` (where login is required) or vice-versa —
   *  the existing 22 specs stay single-user; a mode-specific spec is named `*.<mode>.spec.ts`. */
  readonly testMatch: RegExp;
  /** The webServer env: `AUTH_MODE` + secrets + isolated DB/assets + the port pair (the stack reads PORT /
   *  VITE_PORT / VITE_API_TARGET / DATABASE_URL / ASSETS_DIR). */
  readonly webServerEnv: Readonly<Record<string, string>>;
  /** Whether `global-setup.ts` runs the multi-user seed (localMultiUser + a member account) for this mode. */
  readonly seedMultiUser: boolean;
  /** The built client the SERVER origin serves (`CLIENT_DIST_DIR`), so no module compiles on demand. The config
   *  builds it before the first booted mode. Unset only for the dev-target drive, whose origin is the operator's vite. */
  readonly servedClient?: string;
  /** Whether the specs drive the client's vite dev server (the document that installs `__orb`) instead of the
   *  server's bundle. Single-user only: the other modes' auth callbacks are registered at the server origin, so
   *  their document must be the server's. A dev-client mode also omits `servedClient` and `CLIENT_DIST_DIR`:
   *  the stack's dev supervisor starts vite only when it has no bundle to serve, and a pinned bundle would make
   *  the server the front door while the specs waited on vite. */
  readonly devClient: boolean;
}

const SESSION_SECRET = "orbweaver-e2e-multimode-session-secret-insecure";
const CREDENTIALS_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const E2E_TEST_SUFFIXES = TEST_KIND_DEFINITIONS.filter(({ family }) => family === "e2e").map(({ suffix }) => suffix);
const E2E_TEST_SUFFIX_PATTERN = E2E_TEST_SUFFIXES.map((suffix) => suffix.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|");
const E2E_TEST_END_PATTERN = `(?:${E2E_TEST_SUFFIX_PATTERN})$`;

/**
 * The `/api/_debug/*` credential every mode stack boots with — the harness's ONLY way onto that surface
 * since AUTHFIX-2 (2026-08-07).
 *
 * Before that fix the debug gate's admin arm admitted the UN-CREDENTIALED owner fallback, so the debug
 * witnesses (`fetchWireCaptures` / `inspectChatDb` / `fetchDebugErrors` in `trpc.ts`) worked with a bare
 * `fetch` and no header. That convenience WAS the hole — on a real box it served provider request bodies to
 * anyone who could reach the port — so the harness now presents the operator token like any other client.
 * Set here (webServerEnv) and read there (`trpc.ts::debugHeaders`); the two must not drift, which is why
 * this is one exported constant rather than two literals.
 *
 * Dev-only and deliberately non-secret, exactly like SESSION_SECRET/CREDENTIALS_KEY above — these stacks are
 * throwaway (`E2E_HARNESS=on`, isolated DB + ports). Under `E2E_ALLOW_DEV_TARGET=1` the project boots the
 * operator's dev stack VERBATIM, whose checked-in `.env` supplies its own `DEBUG_TOKEN` and wins (that path
 * omits `ORB_ENV_NO_OVERRIDE`): export `DEBUG_TOKEN=<that value>` in the runner's shell for the debug
 * witnesses to read there.
 */
export const E2E_DEBUG_TOKEN = "orbweaver-e2e-debug-token-insecure";

/**
 * EACH MODE'S OWN record + server/client log dir (`STACK_RUN_DIR`) — the instrument gap.
 *
 * All three mode stacks used to leave `STACK_RUN_DIR` unset, so all three wrote `.cache/stack/server.log`,
 * `client.log` AND `stack.pgid`. When `smoke.spec.ts` got `ECONNREFUSED 127.0.0.1:8796` in the 2026-09-06
 * `--full` run, the single-user server's crash reason was UNRECOVERABLE: the forward-header stack booting on
 * :8798 had already rotated and overwritten the same file. A harness that cannot say why its own server died
 * is an instrument, not a test suite — and the shared `stack.pgid` was the same collision one step worse,
 * since `stop`/`status` read it.
 *
 * It rides the mode's run-owned throwaway state root, next to its DB and assets, rather
 * than minting a second convention; the stack creates it, so nothing has to pre-create it.
 */
const STACK_RUN_SUBDIR = "stack";

/**
 * The BOX OWNER's handle on every harness stack — pinned into each mode's `OWNER_HANDLES` below, and the
 * handle the local fixture resets a password for.
 *
 * WHY IT IS PINNED (the 2026-08-08 e2e-smoke red): `ORB_ENV_NO_FILE`/`ORB_ENV_NO_OVERRIDE` aside, the server
 * resolves WHO the owner is from `OWNER_HANDLES` (else `[DEFAULT_USER_HANDLE]` = "owner"). The operator's
 * checked-in dev `.env` sets `OWNER_HANDLES=<their email>`, and the old `ORB_ENV_NO_OVERRIDE` hatch only
 * flipped PRECEDENCE — a key the harness never set was still FILLED from that file. So the harness stacks
 * booted with the operator's owner identity: `global-setup`'s multi-user seed could not find handle "owner"
 * (`multi-user-seed: owner "owner" not found …`, which aborts the whole run in globalSetup) and
 * `auth-smoke.forward.spec.ts`'s owner case would resolve role=user. It stayed hidden for days only because
 * the pre-D135 owner fallback
 * minted a TWIN row at `DEFAULT_USER_HANDLE` on exactly such a box (`053f422226`) — the seed had been finding
 * that bug's artifact, and the first fresh DB after the fix turned the latent gap red.
 *
 * Identity is part of a mode project's fixture contract, exactly like its DB/assets/ports — so it is
 * DECLARED here, never inherited from whatever box the suite runs on.
 */
const HARNESS_OWNER_HANDLE = "owner";

/** The SSO fixtures carry these groups under the isolated stacks' explicit admission policy. */
export const E2E_SSO_GROUPS = { member: "e2e-members", admin: "e2e-admins", owner: "e2e-owners" } as const;

/** `pnpm e2e:tapes:record` sets this: the tape peer (`support/tape-provider.ts`) forwards to the upstream and writes each tape. */
export const E2E_TAPE_RECORDING = process.env[PROVIDER_TAPE_RECORD_ENV] === "1";
/** The recording run's upstream key variable. The server reads no such name, so a recording seeds no credential. */
export const E2E_TAPE_UPSTREAM_API_KEY_ENV = "E2E_TAPE_UPSTREAM_API_KEY";
/** The upstream key a recording spends; only the recording run reads it, and no tape may hold it. */
export const E2E_TAPE_RECORD_KEY = process.env[E2E_TAPE_UPSTREAM_API_KEY_ENV];
/** The upstream a recording forwards to when set, so a recording can run against a loopback stub. */
export const E2E_TAPE_UPSTREAM_URL = process.env["E2E_TAPE_UPSTREAM_URL"];

/**
 * THE HARNESS'S LOCAL-ENGINE CONNECTION. The harness authors exactly one `vllm` row at the shared generation
 * engine and binds `chat` + `summarize` to it: a per-task model pick is a `connection_bindings` row pointing at a
 * `user_connections` row (inference program §3.2/§7.1), so there is nothing to "pin" without authoring a connection.
 * Its endpoint is the address THIS RUN names (`localEngineBaseUrl`) and its provider is `LOCAL_ENGINE_PROVIDER`
 * (`@orb/tooling/floor/http/local-engine`), the shared id snap's `--stage-connection local` seeds too. The engine is a
 * connection the harness adopts, never something a mode boots, so all three mode stacks dial the same engine.
 *
 * The label that row is minted under. `connection.create` collision-suffixes a duplicate label rather than
 *  refusing it (`verbs/connections.ts::mintLabel`), so the seed must LOOK FIRST — this string is the
 *  harness's idempotency key across re-runs against a surviving DB, and the key the specs look it up by. */
export const E2E_LOCAL_ENGINE_LABEL = "e2e local engine";

/** The model id written when the engine's own `/v1/models` answers nothing (no engine running). The row is
 *  then saved `unchecked` — the product's own typed-id fallback (§7.4), not a fabrication: the
 *  non-live suite is model-free and only needs the row + binding to EXIST. The id is the operator's
 *  default gen model; the launcher that serves it lives outside this repo. */
export const E2E_LOCAL_ENGINE_FALLBACK_MODEL = "Qwen/Qwen3-VL-8B-Instruct";

/**
 * The lane the harness's local-engine row names at setup, from the run's own environment; empty when the run names none.
 * `E2E_BUDDY_SCORECARD_MODEL` when it names a BARE id (a `provider:model` value is the scorecard's hosted arm and says
 * nothing about the local engine), else `E2E_LOCAL_ENGINE_MODEL`.
 *
 * WHY THE SETUP NAMES IT AND NEVER DISCOVERS IT. Seeding that row from the engine's own list takes the list's first id,
 * and on llama-swap a `/v1/models` proxy request SELECTS that lane and unloads whichever model another run holds — a
 * discovery at boot is a boot that can spoil a concurrent run on the box. So a live boot must name its lane (the setup
 * refuses one that does not, `global-setup.ts`), and a named row is written without dialing at all. A spec that measures
 * a model names the same id as its own arm, so the setup and the case agree.
 */
export function setupEngineModel(): string {
  const scorecard = process.env["E2E_BUDDY_SCORECARD_MODEL"]?.trim() ?? "";
  if (scorecard !== "" && !scorecard.includes(":")) {
    return scorecard;
  }
  return process.env["E2E_LOCAL_ENGINE_MODEL"]?.trim() ?? "";
}

/** The env variable a live run sets to the local generation engine's OpenAI-compatible base URL, `/v1` included. */
export const E2E_LOCAL_ENGINE_URL_ENV = "E2E_LOCAL_ENGINE_URL";

/** The address a NON-LIVE run's engine row points at: a plain fixture, never a reserved port. The routine suite is
 *  model-free, so the row only has to EXIST and nothing reads the answer. */
const E2E_LOCAL_ENGINE_FIXTURE_URL = "http://127.0.0.1:8000/v1";

/**
 * The local engine's base URL a run's rows dial. A LIVE run names it (`E2E_LOCAL_ENGINE_URL`) and is REFUSED here when it
 * does not — the same shape as the lane's refusal ({@link setupEngineModel}): the harness never assumes a port, because
 * orbweaver neither starts nor reserves the operator's engine. A non-live run gets the plain fixture address.
 *
 * Read at CALL time, never at import: a module-level read would freeze whichever shell started the worker, and a live
 * run's engine would leak into a non-live spec.
 */
export function localEngineBaseUrl(): string {
  const named = process.env[E2E_LOCAL_ENGINE_URL_ENV]?.trim() ?? "";
  if (named !== "") {
    return named;
  }
  if (process.env["E2E_LIVE"] === "1") {
    throw new Error(
      `e2e: a live boot names the local engine's address — set ${E2E_LOCAL_ENGINE_URL_ENV} to its OpenAI-compatible base URL (…/v1). The harness never assumes a port: orbweaver does not start or reserve your engine.`,
    );
  }
  return E2E_LOCAL_ENGINE_FIXTURE_URL;
}

/**
 * The F12 private-endpoint admission every mode stack boots with, DECLARED rather than inherited (the
 * `OWNER_HANDLES` posture two blocks up, for the same reason).
 *
 * `connection.create` refuses an `auth: endpoint` row whose base URL is a private address this deployment
 * does not admit (`verbs/connections.ts::requireBaseUrl` → `infra/network::endpointAdmission`), and the
 * allowlist's env floor is born loopback ONLY under `AUTH_MODE=single-user`
 * (`settings/effective-config/layer.ts::privateEndpointAllowlistFloor`) — EMPTY on `local` and
 * `forward-header`. Both of those stacks author loopback endpoint rows (this engine; the local mode's
 * scripted fixture provider at `E2E_RUN_PORTS.fixtureProvider`), so without this they would be refused at the
 * write seam. It is NOT the same key as `EGRESS_ALLOWLIST` below: that one widens the non-safeFetch egress
 * backstop at connect time, this one is the write-time admission.
 */
const LOOPBACK_ENDPOINT_ALLOWLIST = "127.0.0.1";

/** The seeded local-mode credentials (owner via reset, member via createUser) — shared by the seed step and
 *  the specs' `loginLocal(...)` calls. Same handles the dev `pnpm fixture` recipe uses. */
export const LOCAL_OWNER = { handle: HARNESS_OWNER_HANDLE, password: "owner-dev-pass" } as const;
export const LOCAL_MEMBER = { handle: "member", password: "member-dev-pass" } as const;

// ── single-user (the default lane; the existing 22 specs) — ISOLATED ports 8796/5181 + its own DB/assets
// under .cache, exactly like the local/forward projects. AUTH_MODE=single-user, the operator's loopback
// engine adopted as a connection (isolation is of the DB, never the GPU), WIRE_CAPTURE on (the @live specs
// read /api/_debug/wire/captures).
//
// `E2E_ALLOW_DEV_TARGET=1` flips this project back to the pre-2026-08-01 shape: the dev ports 8788/5173 and
// NO DATABASE_URL pin, i.e. the operator's real dev stack + dev DB (reused, not booted — see
// playwright.config.ts). That is the supervised-live-drive escape hatch, and it waives the target guard. ──
/** Is the single-user project deliberately aimed at the operator's dev stack (`E2E_ALLOW_DEV_TARGET=1`)? Read by `playwright.config.ts` (reuse the running stack instead of booting one) and by `global-setup.ts` (waive the target guard). */
export const DEV_TARGET_ALLOWED = devTargetAllowed(process.env);

/**
 * `E2E_DEV_CLIENT=1` moves the single-user project's front door from the server's built bundle to the
 * stack's own vite dev server, so the document is the client's dev build and installs the agent bridge
 * (`__orb`: the console-error ring, the query cache, the render heatmap, the bus). A spec that must ask
 * what the app ACTUALLY rendered or threw mid-flow — the buddy UAT reading the Den while a build runs —
 * has no other way to see it: the shipped bundle never installs the bridge (tests/e2e/support/surface-flow.ts).
 *
 * Prod stays the default. The shipped bundle is what most suites must prove, and the bridge's presence is
 * itself a difference from what ships, so a run opts in and says so.
 */
export const DEV_CLIENT_ENV = "E2E_DEV_CLIENT";
const DEV_CLIENT = devClientEnabled(process.env);

// The one rule for the `E2E_DEV_CLIENT` switch: only the literal `"1"` opts in.
function devClientEnabled(rawEnv: Readonly<Record<string, string | undefined>>): boolean {
  return rawEnv[DEV_CLIENT_ENV] === "1";
}

/** The Playwright project-metadata key carrying {@link ModeProject.devClient}, so a spec and the surface flow
 *  read the same fact the config published instead of re-deriving it from the runner's env. */
export const DEV_CLIENT_METADATA = "devClient";

/** Does this Playwright project drive the dev front door? Read from the project metadata the boot configuration
 *  published, so a worker and the surface flow agree with the webServer the spec is talking to. */
export function devClientProject(metadata: Readonly<Record<string, unknown>>): boolean {
  return metadata[DEV_CLIENT_METADATA] === true;
}
const corpusDirectory = process.env["E2E_CORPUS_FIXTURE"];
const localCorpusDirectory = process.env["E2E_CORPUS_LOCAL_FIXTURE"];
if (localCorpusDirectory !== undefined && corpusDirectory === undefined) {
  throw new Error("A local corpus clone requires its owning corpus run");
}
/** Run-only credentials never enter the portable corpus. */
export const CORPUS_LOCAL_PASSWORDS = { owner: process.env["E2E_CORPUS_OWNER_PASSWORD"], member: process.env["E2E_CORPUS_MEMBER_PASSWORD"] };
const RUN_ONLY_PASSWORD_BYTES = 16;
/** A fresh run-only password for an account a spec mints on a corpus clone: a credential, so random by design. */
export function runOnlyPassword(): string {
  return randomBytes(RUN_ONLY_PASSWORD_BYTES).toString("hex");
}
if (corpusDirectory !== undefined && (DEV_TARGET_ALLOWED || process.env["E2E_LIVE"] === "1")) {
  throw new Error("E2E_CORPUS_FIXTURE cannot target the dev stack or live engines");
}
/** A caller-prepared clone selected before Playwright starts its webServers; ordinary modes do not load it. */
export const SELECTED_CORPUS_FIXTURE = corpusDirectory === undefined ? undefined : loadCorpusFixture(corpusDirectory);
/** The local-auth stack owns a different writable clone from single-user. */
export const SELECTED_LOCAL_CORPUS_FIXTURE = localCorpusDirectory === undefined ? undefined : loadCorpusFixture(localCorpusDirectory);
/** Additive corpus qualification retains ordinary smoke reports and failure artifacts in the same job. */
export const E2E_REPORT_PREFIX = SELECTED_CORPUS_FIXTURE === undefined ? "reports/e2e" : (process.env["E2E_CORPUS_REPORT_PREFIX"] ?? "reports/e2e-corpus");
for (const fixture of [SELECTED_CORPUS_FIXTURE, SELECTED_LOCAL_CORPUS_FIXTURE]) {
  if (fixture?.privateParent !== undefined) {
    assertPrivateCorpusOutputArguments(process.argv);
    assertPrivateCorpusNetwork();
    assertPrivateCorpusOutput(fixture.privateParent, E2E_REPORT_PREFIX);
    assertPrivateCorpusOutput(fixture.privateParent, join(tmpdir(), "private-browser-temporary"));
  }
}
const stFolderDirectory = process.env["E2E_ST_FOLDER"];
if (stFolderDirectory !== undefined && SELECTED_CORPUS_FIXTURE?.privateParent === undefined) {
  throw new Error("E2E_ST_FOLDER is private input and requires a private corpus run");
}
/** A local SillyTavern library folder; only a private corpus run, whose artifacts stay in its owner, accepts one. */
export const SELECTED_ST_FOLDER = stFolderDirectory;
function isolatedDataEnv(mode: string): Readonly<Record<string, string>> {
  const root = join(E2E_RUN_ROOT, mode);
  return {
    DATA_DIR: root,
    DATABASE_URL: `file:${join(root, "orb.db")}`,
    ASSETS_DIR: join(root, "assets"),
    STACK_RUN_DIR: join(root, STACK_RUN_SUBDIR),
    ...(SELECTED_CORPUS_FIXTURE === undefined ? { LOCAL_LIGHT_PREFETCH: "off", LOCAL_LIGHT_CACHE_DIR: join(CHECKOUT_ROOT, ".cache", "e2e", "models") } : {}),
  };
}

// The suite boots the app many times a minute for one owner, which a real session never does: a corpus cell peaked
// near 900 tRPC requests in one window against the 600 default. Production's default is untouched.
const E2E_RATE_LIMIT_AUTHED = "1200";
const SINGLE_BACKEND_PORT = String(DEV_TARGET_ALLOWED ? DEV_PORTS.server : E2E_RUN_PORTS.stacks.singleUser.server);
const SINGLE_VITE_PORT = String(DEV_TARGET_ALLOWED ? DEV_PORTS.vite : E2E_RUN_PORTS.stacks.singleUser.vite);
// The operator's dev stack is reached at `localhost` (its own binding); a harness stack is reached at the loopback
// address every other harness origin uses.
const SINGLE_VITE_ORIGIN = `http://${DEV_TARGET_ALLOWED ? "localhost" : "127.0.0.1"}:${SINGLE_VITE_PORT}`;
export const SINGLE_USER: ModeProject = {
  name: "single-user",
  baseUrl: DEV_TARGET_ALLOWED || DEV_CLIENT ? SINGLE_VITE_ORIGIN : `http://127.0.0.1:${SINGLE_BACKEND_PORT}`,
  backendUrl: `http://127.0.0.1:${SINGLE_BACKEND_PORT}`,
  ...(DEV_TARGET_ALLOWED || DEV_CLIENT ? {} : { servedClient: E2E_CLIENT_DIR }),
  devClient: DEV_TARGET_ALLOWED || DEV_CLIENT,
  // Every spec EXCEPT the mode-specific ones (`*.local.spec.ts` / `*.forward.spec.ts` / `*.oidc.spec.ts`).
  testMatch: new RegExp(`(?<!\\.(?:local|forward|oidc))${E2E_TEST_END_PATTERN}`, "u"),
  webServerEnv: {
    AUTH_MODE: "single-user",
    SESSION_SECRET: "orbweaver-dev-only-session-secret-insecure",
    CREDENTIALS_KEY,
    LOCAL_INITIAL_PASSWORD: "orbweaver-dev-password",
    WIRE_CAPTURE: "on",
    // The rpg flight recorder: `rpg-lite-loop.spec.ts`'s live-loop poll needs ONE observable that
    // becomes true only after the state round SETTLED, and the `flush` trace event is it — the arm it used
    // before (an empty debug-error ring) is true on tick one, so the barrier never barriered. Cheap: an
    // in-memory ring plus the host-only /api/_debug/rpg/traces route, both no-ops when this key is absent.
    RPG_TRACE: "on",
    DEBUG_TOKEN: E2E_DEBUG_TOKEN,
    E2E_HARNESS: "on",
    // The dev-target escape hatch boots/reuses the dev stack VERBATIM (its own .env-driven DB) — pinning
    // ports or a DB there would defeat the point of asking for the operator's stack.
    ...(DEV_TARGET_ALLOWED
      ? {}
      : {
          PORT: SINGLE_BACKEND_PORT,
          RATE_LIMIT_AUTHED: E2E_RATE_LIMIT_AUTHED,
          // The dev supervisor starts vite ONLY when it has no bundle to serve; leaving `CLIENT_DIST_DIR` off is
          // what makes the front door the vite document (and the client's dev bridge) instead of a built copy.
          ...(DEV_CLIENT ? {} : { CLIENT_DIST_DIR: E2E_CLIENT_DIR }),
          VITE_PORT: SINGLE_VITE_PORT,
          VITE_API_TARGET: `http://127.0.0.1:${SINGLE_BACKEND_PORT}`,
          // The whole data root, so the generated secrets and every cache land under .cache too.
          ...isolatedDataEnv("single"),
          OWNER_HANDLES: SELECTED_CORPUS_FIXTURE?.wire.reads["sessions.me"][0]?.output.handle ?? HARNESS_OWNER_HANDLE,
          PRIVATE_ENDPOINT_ALLOWLIST: LOOPBACK_ENDPOINT_ALLOWLIST,
          EGRESS_ALLOWLIST: "127.0.0.1",
          ORB_ENV_NO_FILE: "1",
          ...(SELECTED_CORPUS_FIXTURE === undefined
            ? {}
            : {
                DATA_DIR: SELECTED_CORPUS_FIXTURE.layout.root,
                DATABASE_URL: SELECTED_CORPUS_FIXTURE.layout.databaseUrl,
                ASSETS_DIR: SELECTED_CORPUS_FIXTURE.layout.assets,
                STACK_RUN_DIR: join(SELECTED_CORPUS_FIXTURE.layout.root, STACK_RUN_SUBDIR),
              }),
        }),
  },
  seedMultiUser: false,
};

const CORPUS_DEVICES = ["Desktop Chrome", "Pixel 7"] as const;

function corpusCellName(modeName: string, device: (typeof CORPUS_DEVICES)[number], chatStyle: string): string {
  return `corpus-${modeName === "local" ? "local-" : ""}${device === "Desktop Chrome" ? "desktop" : "phone"}-${chatStyle}`;
}

/**
 * The account a local corpus cell's spec signs in as when it must meet the real first-run persona ask. The harness stack
 * auto-creates a persona for every account (`domain/persona/seeder/default.ts`); these handles, named to the server in
 * `E2E_FIRST_RUN_ASK_HANDLES`, are the only accounts it leaves alone. A cell mints its own because the cells share one database.
 */
export function firstRunAskHandle(projectName: string): string {
  return `ask-${projectName.replace(/^corpus-local-/u, "")}`;
}
const FIRST_RUN_ASK_HANDLES = CORPUS_DEVICES.flatMap((device) =>
  THEME_CHAT_STYLES.map((chatStyle) => firstRunAskHandle(corpusCellName("local", device, chatStyle))),
);

// ── local (cookie/BFF sessions) — ports 8799/5183, ISOLATED DB/assets under .cache. AUTH_MODE=local +
// the local-mode secrets; global-setup flips localMultiUser on + seeds a member. adopt-only + WIRE_CAPTURE
// so the member-strip @live spec can plant a lie AND (optionally) drive a real turn. ──
const LOCAL_BACKEND_PORT = String(E2E_RUN_PORTS.stacks.local.server);
const LOCAL_VITE_PORT = String(E2E_RUN_PORTS.stacks.local.vite);
// Module-local (fed into MODE_PROJECTS below; only SINGLE_USER is exported — the config's reuse-check needs it).
const LOCAL: ModeProject = {
  name: "local",
  baseUrl: `http://127.0.0.1:${LOCAL_BACKEND_PORT}`,
  backendUrl: `http://127.0.0.1:${LOCAL_BACKEND_PORT}`,
  servedClient: E2E_CLIENT_DIR,
  // Single-user is the mode the bridge-interrogation runs drive; a second front door per mode would need its
  // own proof, so the rest stay on the server's bundle.
  devClient: false,
  // A corpus run takes only the corpus-prefixed local specs: the others seed through global-setup or drive live engines.
  testMatch: new RegExp(`${SELECTED_CORPUS_FIXTURE === undefined ? "" : "/corpus-[^/]*"}\\.local${E2E_TEST_END_PATTERN}`, "u"),
  webServerEnv: {
    AUTH_MODE: "local",
    SESSION_SECRET,
    CREDENTIALS_KEY,
    LOCAL_INITIAL_PASSWORD: LOCAL_OWNER.password,
    WIRE_CAPTURE: "on",
    DEBUG_TOKEN: E2E_DEBUG_TOKEN,
    E2E_HARNESS: "on",
    E2E_FIRST_RUN_ASK_HANDLES: FIRST_RUN_ASK_HANDLES.join(","),
    PORT: LOCAL_BACKEND_PORT,
    CLIENT_DIST_DIR: E2E_CLIENT_DIR,
    VITE_PORT: LOCAL_VITE_PORT,
    VITE_API_TARGET: `http://127.0.0.1:${LOCAL_BACKEND_PORT}`,
    ...isolatedDataEnv("local"),
    // The reasoning-strip spec's scripted BYO provider (support/fixture-provider.ts) is a loopback endpoint the
    // custom-byo runner reaches via a raw fetch → the global egress firewall. Allowlist loopback so the box can
    // reach its OWN configured backend (127.0.0.1); the operator legitimately trusts loopback egress on a test
    // box. safeFetch paths stay self-enforcing regardless — this only widens the NON-safeFetch backstop.
    EGRESS_ALLOWLIST: "127.0.0.1",
    // The local specs log in the seeded member MANY times within a minute, all from 127.0.0.1 — the default
    // per-IP login throttle (10/min) 429s partway through a serial run. Raise it for the isolated test stack
    // (the throttle itself is proven in auth-routes' own tests; here it is noise on a single-tenant loopback).
    RATE_LIMIT_LOGIN: "1000",
    RATE_LIMIT_AUTHED: E2E_RATE_LIMIT_AUTHED,
    OWNER_HANDLES: SELECTED_LOCAL_CORPUS_FIXTURE?.wire.reads["sessions.me"][0]?.output.handle ?? HARNESS_OWNER_HANDLE,
    PRIVATE_ENDPOINT_ALLOWLIST: LOOPBACK_ENDPOINT_ALLOWLIST,
    ORB_ENV_NO_FILE: "1",
    ...(SELECTED_LOCAL_CORPUS_FIXTURE === undefined
      ? {}
      : {
          DATA_DIR: SELECTED_LOCAL_CORPUS_FIXTURE.layout.root,
          DATABASE_URL: SELECTED_LOCAL_CORPUS_FIXTURE.layout.databaseUrl,
          ASSETS_DIR: SELECTED_LOCAL_CORPUS_FIXTURE.layout.assets,
          STACK_RUN_DIR: join(SELECTED_LOCAL_CORPUS_FIXTURE.layout.root, STACK_RUN_SUBDIR),
        }),
  },
  seedMultiUser: true,
};

// ── forward-header (SSO trusted-proxy) — ports 8798/5182, isolated DB/assets. AUTH_MODE=forward-header +
// FORWARD_AUTH_VERIFY_JWT=true + the public half of the pair below in FORWARD_AUTH_JWKS. The actor mints a
// signed JWT in-test (jose) — no external IdP, no login. ──

/** DEV-ONLY deterministic signing pair, insecure by design like the other literals here. The stack holds the public
 *  half and an actor signs with the private half, so the key must be fixed across the Playwright processes. */
const E2E_FORWARD_PUBLIC_JWK = {
  kty: "EC",
  crv: "P-256",
  x: "Otrkql_0jyVYuq3SvTO0cEO-saYX8ShbGTuwGU6-fsg",
  y: "3JMjbNfrfZHYdjiYLKJOFq6trb7AQzk4bQ7TynLN6LE",
  kid: "e2e-forward-key",
  alg: "ES256",
  use: "sig",
} as const;
export const E2E_FORWARD_PRIVATE_JWK = { ...E2E_FORWARD_PUBLIC_JWK, d: "eabU0IfYzRHWew1FRwtaolYPant_p6hBrTcaEYJF0mw" } as const;
/** The stack requires both beside `FORWARD_AUTH_JWKS`, and the actor signs them into every token. */
export const E2E_FORWARD_JWT_ISSUER = "https://e2e-forward.invalid/application/o/orbweaver/";
export const E2E_FORWARD_JWT_AUDIENCE = "e2e-forward-client";

const FWD_BACKEND_PORT = String(E2E_RUN_PORTS.stacks.forwardHeader.server);
const FWD_VITE_PORT = String(E2E_RUN_PORTS.stacks.forwardHeader.vite);
const FORWARD_HEADER: ModeProject = {
  name: "forward-header",
  baseUrl: `http://127.0.0.1:${FWD_BACKEND_PORT}`,
  backendUrl: `http://127.0.0.1:${FWD_BACKEND_PORT}`,
  servedClient: E2E_CLIENT_DIR,
  devClient: false,
  testMatch: new RegExp(`\\.forward${E2E_TEST_END_PATTERN}`, "u"),
  webServerEnv: {
    AUTH_MODE: "forward-header",
    SESSION_SECRET,
    CREDENTIALS_KEY,
    FORWARD_AUTH_VERIFY_JWT: "true",
    FORWARD_AUTH_JWKS: JSON.stringify({ keys: [E2E_FORWARD_PUBLIC_JWK] }),
    FORWARD_AUTH_JWT_ISSUER: E2E_FORWARD_JWT_ISSUER,
    FORWARD_AUTH_JWT_AUDIENCE: E2E_FORWARD_JWT_AUDIENCE,
    DEBUG_TOKEN: E2E_DEBUG_TOKEN,
    E2E_HARNESS: "on",
    PORT: FWD_BACKEND_PORT,
    CLIENT_DIST_DIR: E2E_CLIENT_DIR,
    VITE_PORT: FWD_VITE_PORT,
    VITE_API_TARGET: `http://127.0.0.1:${FWD_BACKEND_PORT}`,
    ...isolatedDataEnv("forward"),
    // The owner case in auth-smoke.forward.spec.ts asserts THIS handle resolves role=owner.
    OWNER_HANDLES: HARNESS_OWNER_HANDLE,
    OWNER_GROUP: E2E_SSO_GROUPS.owner,
    OIDC_ADMIN_GROUPS: E2E_SSO_GROUPS.admin,
    OIDC_ALLOWED_GROUPS: E2E_SSO_GROUPS.member,
    PRIVATE_ENDPOINT_ALLOWLIST: LOOPBACK_ENDPOINT_ALLOWLIST,
    ORB_ENV_NO_FILE: "1",
  },
  seedMultiUser: false,
};

// ── oidc (the app is an OIDC client, cookie/BFF sessions) — ports 8795/5184, isolated DB/assets, and the HTTPS
// mock issuer on 8794 (`support/oidc-issuer.ts`). The real `openid-client` discovery and code grant run unchanged:
// the issuer is HTTPS because discovery refuses an insecure one, and the server child trusts its self-signed
// certificate through `NODE_EXTRA_CA_CERTS` alone. An env-selectable token exchange would be an authentication
// bypass wearing a test affordance, so none exists.
//
// THE SPEC ORIGIN IS THE SERVER, NOT VITE (as for every mode now). The issuer sends the browser back to the callback the server derived
// from the request Host; through the vite proxy (`changeOrigin`, no `xfwd`) that Host is the server's own, so the
// callback would land on an origin that serves no client. The server therefore serves a built client
// (`CLIENT_DIST_DIR`, built once per run by the first booted webServer), and the browser, the callback and the
// redirect allowlist all name one origin. Vite still boots with the stack; nothing reads it.
const OIDC_BACKEND_PORT = String(E2E_RUN_PORTS.stacks.oidc.server);
const OIDC_ORIGIN = `http://127.0.0.1:${OIDC_BACKEND_PORT}`;
const OIDC_CALLBACK_ROUTE = "/api/auth/oidc/callback";
// Absolute: the playwright config mints the certificate and the server child reads it, each from its own cwd.
const OIDC_STATE_DIR = join(E2E_RUN_ROOT, "oidc");
const OIDC_ISSUER_DIR = join(OIDC_STATE_DIR, "issuer");

/** The issuer's loopback certificate and key. The config calls this before the oidc stack boots, so
 *  `NODE_EXTRA_CA_CERTS` names a real file; importing this module mints nothing. */
export function oidcIssuerTls(): IssuerTls {
  return ensureIssuerTls(OIDC_ISSUER_DIR);
}

/** The registered client and the issuer it trusts. Dev-only literals, like SESSION_SECRET above. */
export const OIDC_CLIENT = {
  issuerUrl: `https://127.0.0.1:${String(E2E_RUN_PORTS.oidcIssuer)}`,
  issuerPort: E2E_RUN_PORTS.oidcIssuer,
  clientId: "orbweaver-e2e",
  clientSecret: "orbweaver-e2e-oidc-client-secret-insecure",
  providerName: "E2E IdP",
} as const;

/** The oidc project; the config mints its issuer certificate when this stack boots. */
export const OIDC_MODE: ModeProject = {
  name: "oidc",
  baseUrl: OIDC_ORIGIN,
  backendUrl: OIDC_ORIGIN,
  testMatch: new RegExp(`\\.oidc${E2E_TEST_END_PATTERN}`, "u"),
  servedClient: E2E_CLIENT_DIR,
  // The issuer returns the browser to the callback the SERVER derived from the request Host (see above), so a
  // vite front door would strand the session on an origin whose document is the built bundle: never the bridge.
  devClient: false,
  webServerEnv: {
    AUTH_MODE: "oidc",
    SESSION_SECRET,
    CREDENTIALS_KEY,
    OIDC_ISSUER: OIDC_CLIENT.issuerUrl,
    OIDC_CLIENT_ID: OIDC_CLIENT.clientId,
    OIDC_CLIENT_SECRET: OIDC_CLIENT.clientSecret,
    OIDC_REDIRECT_URIS: `${OIDC_ORIGIN}${OIDC_CALLBACK_ROUTE}`,
    OIDC_PROVIDER_NAME: OIDC_CLIENT.providerName,
    // OIDC_SIGNUP stays at its default, off: a new identity is JIT-closed, the gate a signup invite turns into a
    // pending join.
    NODE_EXTRA_CA_CERTS: issuerCertPath(OIDC_ISSUER_DIR),
    CLIENT_DIST_DIR: E2E_CLIENT_DIR,
    DEBUG_TOKEN: E2E_DEBUG_TOKEN,
    E2E_HARNESS: "on",
    PORT: OIDC_BACKEND_PORT,
    VITE_PORT: String(E2E_RUN_PORTS.stacks.oidc.vite),
    VITE_API_TARGET: OIDC_ORIGIN,
    ...isolatedDataEnv("oidc"),
    OWNER_HANDLES: HARNESS_OWNER_HANDLE,
    OWNER_GROUP: E2E_SSO_GROUPS.owner,
    OIDC_ADMIN_GROUPS: E2E_SSO_GROUPS.admin,
    OIDC_ALLOWED_GROUPS: E2E_SSO_GROUPS.member,
    // Discovery, token and JWKS reach the loopback issuer through the configured-endpoint egress.
    EGRESS_ALLOWLIST: "127.0.0.1",
    PRIVATE_ENDPOINT_ALLOWLIST: LOOPBACK_ENDPOINT_ALLOWLIST,
    ORB_ENV_NO_FILE: "1",
  },
  seedMultiUser: false,
};

/**
 * The env Playwright starts `mode`'s webServer with. Playwright spawns it over the runner's whole `process.env`, so
 * an entry set to `undefined` is the only way to keep a runner variable out: Node's spawn drops it. Every
 * credential-shaped runner variable is unset this way, the recording key included, so a webServer never seeds or
 * passes on a key the runner holds. A mode's own value wins.
 */
export function webServerProcessEnv(mode: ModeProject): Readonly<Record<string, string | undefined>> {
  const unset = Object.fromEntries(Object.keys(process.env).flatMap((key) => (isSecretEnvKey(key) ? [[key, undefined] as const] : [])));
  // Under `pnpm unwired coverage` every process the webServer starts dumps its V8 coverage; the merge keeps only the
  // product's processes, so the supervisor and the client build cost disk, never a false hit.
  const coverage = coverageDirectory();
  const v8 = coverage === undefined ? {} : Object.fromEntries([["NODE_V8_COVERAGE", join(coverage, COVERAGE_LAYOUT.node)]]);
  return { ...unset, ...mode.webServerEnv, ...v8 };
}

/** Every mode project the config builds a project + webServer for. */
export const MODE_PROJECTS: readonly ModeProject[] =
  SELECTED_CORPUS_FIXTURE === undefined ? [SINGLE_USER, LOCAL, FORWARD_HEADER, OIDC_MODE] : [SINGLE_USER, LOCAL];

/** Native browser projects share a mode stack; corpus cells derive their style from production. */
export const CORPUS_PROJECT_CELLS = [SINGLE_USER, LOCAL].flatMap((mode) =>
  CORPUS_DEVICES.flatMap((device) =>
    THEME_CHAT_STYLES.map((chatStyle) => ({
      name: corpusCellName(mode.name, device, chatStyle),
      mode,
      device,
      chatStyle,
    })),
  ),
);

// The buddy's phone lane: one extra Playwright project on the SAME single-user stack, a Pixel 7 rather than a desktop
// Chrome, narrowed to the buddy journeys. It is not a corpus cell (those carry a chat style and clone fixtures) and it
// is not a second auth mode (one webServer per mode): it exists because a build's console, prompt and review are the
// places a phone fold bites, and the desktop project is the only place they were ever driven.
export const BUDDY_PHONE_PROJECT = "buddy-phone";
const BUDDY_PHONE_DEVICE = "Pixel 7";
/** The specs the phone lane drives: the buddy's live journey and its routine (taped) twin. */
const BUDDY_PHONE_TESTS = /(?:live-)?buddy[^/]*\.spec\.ts$/u;
/** The project descriptors: the mode's own desktop project, plus the phone lane on the single-user stack. */
interface BrowserProject {
  readonly name: string;
  readonly mode: ModeProject;
  readonly device: string;
  readonly chatStyle: string | undefined;
  readonly testMatch?: RegExp;
}

export const BROWSER_PROJECTS: readonly BrowserProject[] =
  SELECTED_CORPUS_FIXTURE === undefined
    ? [
        ...MODE_PROJECTS.map((mode): BrowserProject => ({ name: mode.name, mode, device: "Desktop Chrome", chatStyle: undefined })),
        { name: BUDDY_PHONE_PROJECT, mode: SINGLE_USER, device: BUDDY_PHONE_DEVICE, chatStyle: undefined, testMatch: BUDDY_PHONE_TESTS },
      ]
    : CORPUS_PROJECT_CELLS;

const PROJECT_OPTION = "--project";
const PROJECT_OPTION_PREFIX = `${PROJECT_OPTION}=`;

interface ProjectSelection {
  readonly patterns: readonly RegExp[] | undefined;
  readonly forwarded: readonly string[];
}

/** Match native project syntax and remove exactly those selectors before a cell supplies its own. */
export function parseProjectSelection(argv: readonly string[]): ProjectSelection {
  const names: string[] = [];
  const forwarded: string[] = [];
  let specified = false;
  let collecting = false;
  for (const [index, arg] of argv.entries()) {
    if (arg === "--") {
      forwarded.push(...argv.slice(index));
      break;
    }
    if (arg.length > 1 && arg.startsWith("-")) {
      collecting = false;
    }
    if (arg === PROJECT_OPTION) {
      specified = true;
      collecting = true;
    } else if (arg.startsWith(PROJECT_OPTION_PREFIX)) {
      // Native equals syntax binds one value; only the separate flag consumes following non-option tokens.
      specified = true;
      names.push(arg.slice(PROJECT_OPTION_PREFIX.length));
    } else if (collecting) {
      names.push(arg);
    } else {
      forwarded.push(arg);
    }
  }
  return {
    patterns: specified ? names.map((name) => new RegExp(`^${name.toLocaleLowerCase().split("*").map(RegExp.escape).join(".*")}$`, "i")) : undefined,
    forwarded,
  };
}

/** The exact CLI-selected modes, shared by stack boot and seed so an unrelated stamped peer is never seeded. */
export function selectedModeProjects(argv: readonly string[]): readonly ModeProject[] {
  const { patterns } = parseProjectSelection(argv);
  const selected = BROWSER_PROJECTS.filter((project) => patterns === undefined || patterns.some((pattern) => pattern.test(project.name.toLocaleLowerCase())));
  return MODE_PROJECTS.filter((mode) => selected.some((project) => project.mode === mode));
}
