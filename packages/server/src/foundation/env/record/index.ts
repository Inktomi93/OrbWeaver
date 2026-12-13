// The env record: the zod schema with its AUTH_MODE boot-fatality, the pure `parseEnv`, and the posture inputs read
// from a parsed record. Nothing here reads the process or the machine; the parse takes the machine's facts and its
// file reader as inputs (dep-cruiser `env-record-reads-no-host`), so every tier may take a record from this module.

import type { AUTH_MODES, AuthFallback, InstallKind } from "@orb/contracts/identity";
import {
  AUTH_FALLBACK_FILL_KEY,
  AUTH_FALLBACK_KEY,
  AUTH_FALLBACK_TRUSTED_PEERS_KEY,
  AUTH_FALLBACKS,
  authModeSchema,
  BIND_HOST_KEY,
  MIN_PASSWORD_LENGTH,
  OIDC_CLIENT_ID_KEY,
  OIDC_CLIENT_SECRET_KEY,
  OIDC_ISSUER_KEY,
  OIDC_REDIRECT_URIS_KEY,
  OWNER_FALLBACK,
  OWNER_HANDLES_KEY,
  shareRelayKindSchema,
} from "@orb/contracts/identity";
import {
  LOCAL_LIGHT_EMBED_DTYPE_DEFAULT,
  LOCAL_LIGHT_EMBED_DTYPES,
  localLightCpuPercentSchema,
  localLightDeviceSchema,
  localLightQueryWorkerSchema,
} from "@orb/contracts/inference";
import { RESERVED_CLAUDE_ENV_KEYS } from "@orb/contracts/preset";
import type { LogLevel } from "@orb/contracts/settings";
import { LOG_LEVELS } from "@orb/contracts/settings";
import { databasePath } from "@orb/db/local-path";
import { ALLOWED_HOSTS_KEY, parseAllowedHosts } from "@orb/kit/allowed-hosts";
import { envNameKey, secretFileEnvName } from "@orb/kit/env-file";
import { handleKey } from "@orb/kit/handle-key";
import type { Handle } from "@orb/kit/ids";
import { readOwnKey } from "@orb/kit/objects";
import { trimEndWhile } from "@orb/kit/strings";
import { SUPERVISOR_ENV_KEY } from "@orb/kit/supervisor";
import { z } from "zod";
import type { DataLayout } from "#foundation/data-layout";
import { CREDENTIALS_KEY_ENV, DATABASE_URL_KEY, DEFAULT_DATA_DIR, resolveDataLayout, SESSION_SECRET_ENV } from "#foundation/data-layout";
import { NODE_ENVIRONMENTS } from "#primitives/node-environment";
import { allowedHostsEntryRefusal, machineHostnameFor } from "../allowed-hosts.ts";
import { resolveBindPosture } from "../bind.ts";
import { settingInstruction } from "../container.ts";
import type { AllowedHostsInput, BindPostureInput, DiagnosticsPostureInput, OwnerFallbackCredentialInput, OwnerFallbackPeerInput } from "../contract.ts";
import { ENV_SWITCH } from "../contract.ts";
import { parseOwnerFallbackTrustedPeers, resolveOwnerFallbackPeers } from "../fallback-peers.ts";
import { operatorJwksSchema } from "../operator-jwks.ts";
import { trustedPrivateRangeRefusal, unreadableTrustedPrivateRanges } from "../private-ranges.ts";
import { EnvRefusedError } from "../refusal/index.ts";

export { publicAddresses, resolveAllowedHosts } from "../allowed-hosts.ts";
export { bindPostureWarnings, loopbackCompanion, loopbackOrigin, resolveBindPosture } from "../bind.ts";
export { fileReadCommand, settingInstruction } from "../container.ts";
export type {
  AllowedHostsInput,
  BindPosture,
  BindPostureInput,
  DiagnosticsPostureInput,
  EnvSwitch,
  OwnerFallbackCredentialInput,
  OwnerFallbackPeerInput,
  OwnerFallbackPeerPosture,
} from "../contract.ts";
export { diagnosticsPostureWarnings, resolveDiagnosticsPosture, resolveOwnerFallbackCredential } from "../diagnostics.ts";
export { ownerFallbackPeerWarnings, parseOwnerFallbackTrustedPeers, resolveOwnerFallbackPeers } from "../fallback-peers.ts";
export { DEBUG_TOKEN_ENV, LOCAL_INITIAL_PASSWORD_ENV, OPENROUTER_API_KEY_ENV } from "../names/index.ts";
export type { OperatorJwks } from "../operator-jwks.ts";
export { parseTrustedPrivateRanges } from "../private-ranges.ts";

const DEFAULT_PORT = 8788;
// The level a server logs at when `LOG_LEVEL` is unset, which the release image leaves it.
const DEFAULT_LOG_LEVEL = "info" satisfies LogLevel;
const MIN_SESSION_SECRET_CHARS = 32;
const RATE_LIMIT_WINDOW_MS_DEFAULT = 60_000;
const RATE_LIMIT_AI_TURN_DEFAULT = 30;
const RATE_LIMIT_PUBLIC_IP_DEFAULT = 60;
const RATE_LIMIT_AUTHED_DEFAULT = 600;
const RATE_LIMIT_LOGIN_DEFAULT = 10;
const PLUGIN_BROKER_WORKER_MAX_DEFAULT = 4;
const PLUGIN_BROKER_MEMORY_LIMIT_BYTES_DEFAULT = 1_073_741_824;

/** The LAUNCH-ONLY env keys: a key here must NEVER appear in the app's own `.env` FILE, and the env
 *  superRefine makes that BOOT-FATAL (owner ruling) rather than merely discouraged. The reason is
 *  the process loader (`../index.ts`): `.env` loads with `override:true`, so a value there is forced into EVERY launch from that
 *  directory — dev AND prod, every mode — which defeats "the prod launcher exports its own posture while dev
 *  falls to the schema default" and is a dev-lockout footgun besides. Each entry carries the sentence an
 *  operator needs to fix it; the generalized shape is what keeps a SECOND launch-time knob from arriving as a
 *  copy of the first predicate. */
const LAUNCH_ONLY_ENV_KEYS = [
  {
    key: AUTH_FALLBACK_KEY,
    why: (): string =>
      ".env's override:true would force it into every mode including dev (lockout risk). Leave it unset and it resolves per AUTH_MODE — 'owner' for single-user, 'deny' for local/oidc/forward-header; to override that, set it in the launcher's environment (`stack up prod` / `docker run -e`), never here.",
  },
  {
    key: AUTH_FALLBACK_TRUSTED_PEERS_KEY,
    why: (inContainer: boolean): string =>
      `it widens who is the un-credentialed OWNER, and .env's override:true would carry that widening into every launch from this directory, including a dev or prod run that never meant to open it. ${
        inContainer
          ? `A container takes it from its own env file, never the app's .env: ${settingInstruction(true, [[AUTH_FALLBACK_TRUSTED_PEERS_KEY, "<CIDR list>"]])}`
          : "On bare metal, export it in the environment of the shell or service that starts the server, never in .env."
      }`,
  },
  {
    key: AUTH_FALLBACK_FILL_KEY,
    why: (): string =>
      "pnpm start sets it beside the AUTH_FALLBACK it fills. In .env it would pass a shell's AUTH_FALLBACK=owner off as that fill, and the in-app switch to password sign-in would restart into a server that refuses to boot. Delete the line.",
  },
  {
    key: SUPERVISOR_ENV_KEY,
    why: (): string =>
      "pnpm start sets it on the server it supervises. In .env it would tell every launch that a supervisor will start it again, so an in-app restart would stop a server that nothing restarts. Delete the line.",
  },
] as const;

/** The launch-only refusal itself, lifted out of the superRefine so a THIRD launch-only knob costs one table row and
 *  no branch in the parse. Every declared key gets its own issue — an operator who pinned two sees two. */
function refuseLaunchOnlyEnvFileKeys(ctx: z.RefinementCtx, inContainer: boolean, envFileKeys: ReadonlySet<string>): void {
  for (const entry of LAUNCH_ONLY_ENV_KEYS) {
    if ([...envFileKeys].some((name) => envNameKey(name) === envNameKey(entry.key))) {
      ctx.addIssue({ code: "custom", path: [entry.key], message: `${entry.key} must not be set in .env — ${entry.why(inContainer)}` });
    }
  }
}

/** A boolean knob's env codec — ONE home for the posture, so no site can drift.
 *
 *  The params are PINNED and the pinning is the whole point: bare `z.stringbool()` is case-INSENSITIVE and
 *  accepts `1/0/yes/no/on/off` (probed on 4.4.3), which would silently WIDEN every boolean knob's accepted
 *  vocabulary. With `{truthy:["true"], falsy:["false"], case:"sensitive"}` the accepted set is byte-identical
 *  to the `z.enum(["true","false"]).transform(v => v === "true")` this replaces: only lowercase `true`/`false`
 *  parse, and `TRUE`/`1`/`yes`/`on`/`""` stay a LOUD boot refusal. `.default()` takes the BOOLEAN (the codec's
 *  output type), so an unset key never runs the string decode at all. */
function envBool(fallback: boolean): z.ZodDefault<z.ZodCodec<z.ZodString, z.ZodBoolean>> {
  return z.stringbool({ truthy: ["true"], falsy: ["false"], case: "sensitive" }).default(fallback);
}

/** A positive safe integer read from env without widening the accepted spelling to exponents or decimals. */
function positiveSafeIntegerEnv(fallback: number): z.ZodDefault<z.ZodCodec<z.ZodString, z.ZodNumber>> {
  return z
    .codec(z.string().regex(/^[1-9]\d*$/u), z.int().positive().max(Number.MAX_SAFE_INTEGER), {
      decode: Number,
      encode: String,
    })
    .default(fallback);
}

/** A blank line in an env file means unset, so a deployment that does not use the key still boots; the path that needs
 *  the key refuses it as missing. */
const blankIsUnset = z
  .string()
  .transform((value) => (value === "" ? undefined : value))
  .optional();

/** A comma list read as its trimmed, non-empty entries; unset is the empty list. */
const commaList = z
  .string()
  .optional()
  .transform(
    (raw): readonly string[] =>
      raw
        ?.split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0) ?? [],
  );

/** The env keys the forward-header signed path cannot boot without. */
const FORWARD_SIGNED_REQUIRED_ENV = ["FORWARD_AUTH_JWT_ISSUER", "FORWARD_AUTH_JWT_AUDIENCE"] as const;

/** The env keys each AUTH_MODE cannot boot without (the superRefine's boot-fatality table). A mapped-type
 *  Record over `AUTH_MODES` — a fifth mode fails `tsc` here rather than silently requiring nothing. The
 *  two credential-less modes are `[]` on purpose: `single-user` needs none, and `forward-header`'s
 *  requirements are conditional (the signed path needs `FORWARD_AUTH_JWKS` and fails CLOSED without it)
 *  rather than hard-fatal at parse. */
const AUTH_MODE_REQUIRED_ENV = {
  "single-user": [],
  // B4 — LOCAL_INITIAL_PASSWORD is NO LONGER required: a fresh local box seeds the owner row with a NULL
  // password and the in-app first-run setup (`POST /api/auth/first-run`, gated on that null) claims it on
  // first visit. Setting LOCAL_INITIAL_PASSWORD still works — it seeds the password at boot, so the first-run
  // screen never appears. SESSION_SECRET is not required at parse in either cookie mode: an unset one is
  // generated beside the db (`infra/crypto/key.ts`), and `entry/lifecycle.ts` refuses a cookie mode only when
  // none could be read or generated. This tier owns no I/O, so the refusal cannot live here.
  local: [],
  oidc: [OIDC_ISSUER_KEY, OIDC_CLIENT_ID_KEY, OIDC_CLIENT_SECRET_KEY, OIDC_REDIRECT_URIS_KEY],
  "forward-header": [],
} as const satisfies Record<(typeof AUTH_MODES)[number], readonly string[]>;

/** What an UNSET `AUTH_FALLBACK` resolves to, PER MODE (the conditional default). A
 *  mapped-type `Record` over `AUTH_MODES`, the same shape and for the same reason as the table above: a
 *  fifth mode fails `tsc` here and its author must state the value, instead of silently inheriting one.
 *
 *  WHY IT IS CONDITIONAL AND NOT ONE FLAT VALUE. The knob answers "what does an UN-CREDENTIALED request
 *  get", and the safe answer is genuinely different per mode, so a single default is wrong for half the
 *  deployments whichever way it points:
 *    • `single-user` has NO other credential — the peer-gated owner fallback IS the mode (the superRefine
 *      below refuses the `deny` pairing as a box that authenticates nobody). `deny` there is not
 *      fail-CLOSED, it is fail-DEAD: the box refuses to boot, so the value protects nothing, and the only
 *      thing a flat `deny` bought was a boot-fatal that every launcher, the vitest floor, the engines
 *      compose tool (a program that writes one file and exits) and every hermetic test that wipes
 *      `process.env` had to paper over with a pin for a value none of them care about.
 *    • every SSO mode (`local`/`oidc`/`forward-header`) has its own credential, so an un-credentialed
 *      request must be DENIED — and it must be denied BY OMISSION, because the hole is a prod SSO
 *      deploy behind a same-host reverse proxy where every request is a loopback peer. That is the half
 *      that is preserved here EXACTLY: no SSO mode can reach `owner` implicitly.
 *  Both owner rulings therefore survive with their inputs unchanged — ("the image ships
 *  single-user + owner so a stranger's first run is usable with no setup") and ("a prod
 *  deploy that omits AUTH_FALLBACK boots safely with SSO"). The refusals are untouched: an EXPLICIT `deny`
 *  under `single-user` and an EXPLICIT `owner` under a prod SSO mode are both still boot-fatal, and
 *  `AUTH_FALLBACK` in the `.env` FILE is still boot-fatal — the operator's own words are still
 *  judged, this table only decides what SILENCE means.
 *
 *  The implicit value is `deny` for every mode but `single-user`, so a new mode needs the right row here. */
export const AUTH_MODE_DEFAULT_FALLBACK = {
  "single-user": "owner",
  local: "deny",
  oidc: "deny",
  "forward-header": "deny",
} as const satisfies Record<(typeof AUTH_MODES)[number], AuthFallback>;

/** Whether the launch environment `source` sets `AUTH_FALLBACK=owner` itself, rather than through the launcher's
 *  single-user fill that {@link AUTH_FALLBACK_FILL_KEY} marks. `.env` cannot hold the key (`LAUNCH_ONLY_ENV_KEYS`), so
 *  such a value came from the shell and outlives a restart into password sign-in. */
export function exportsOwnerFallback(source: Readonly<Record<string, string | undefined>>): boolean {
  const launchValue = (key: string): string | undefined => Object.entries(source).find(([name]) => envNameKey(name) === envNameKey(key))?.[1];
  const value = launchValue(AUTH_FALLBACK_KEY);
  return value === OWNER_FALLBACK && launchValue(AUTH_FALLBACK_FILL_KEY) !== value;
}

/** The resolved `AUTH_FALLBACK`: the operator's explicit value when they stated one, else the per-mode
 *  default above. Called TWICE — once inside the superRefine (the break-glass × widened-peers refusal
 *  judges the EFFECTIVE value, not the declared one) and once in the schema's `.transform`, so the frozen
 *  `env` carries the resolved literal and no consumer has to re-derive it. */
function resolveAuthFallback(mode: (typeof AUTH_MODES)[number], declared: AuthFallback | undefined): AuthFallback {
  return declared ?? AUTH_MODE_DEFAULT_FALLBACK[mode];
}

const envObjectSchema = z
  .object({
    PORT: z.coerce.number().int().positive().default(DEFAULT_PORT),
    NODE_ENV: z.enum(NODE_ENVIRONMENTS).default("development"),
    // Parsed once in the app process, then passed as authenticated-process launch configuration through the
    // app -> watchdog -> broker argv chain. The isolated children do not reread deployment environment.
    PLUGIN_BROKER_WORKER_MAX: positiveSafeIntegerEnv(PLUGIN_BROKER_WORKER_MAX_DEFAULT),
    PLUGIN_BROKER_MEMORY_LIMIT_BYTES: positiveSafeIntegerEnv(PLUGIN_BROKER_MEMORY_LIMIT_BYTES_DEFAULT),
    // The listen interface (`serve({ hostname })`). UNSET is the meaningful default and differs by mode and
    // build: `single-user` ⇒ loopback in every build (no login, so it serves this machine only); every other
    // mode ⇒ node's own default in production (every interface — what the reverse proxy target needs) and
    // loopback on a NON-production build (bind.ts holds the model). An EXPLICIT non-loopback value is
    // boot-fatal below on a non-production build unless ALLOW_DEV_PUBLIC_BIND says otherwise, and under
    // `single-user` unless AUTH_FALLBACK_TRUSTED_PEERS declares the peer set.
    BIND_HOST: z.string().min(1).optional(),
    // The deliberate-LAN-dev opt-in for the rule above. Default false. Never set this on the box that serves
    // the public FQDN: the public deployment runs `pnpm stack up prod` (NODE_ENV=production), where this knob
    // is inert by construction.
    ALLOW_DEV_PUBLIC_BIND: envBool(false),

    // OpenRouter (chat-completions + responses runners, non-Claude models). Optional — omit when running
    // on agent-sdk/max-pro-sub only.
    OPENROUTER_API_KEY: z.string().min(1).optional(),

    LOG_LEVEL: z.enum(LOG_LEVELS).default(DEFAULT_LOG_LEVEL),
    // Gates /api/_debug/*. Unset = off (404). Set (any value) to enable; a request must present it via
    // x-debug-token.
    DEBUG_TOKEN: z.string().min(1).optional(),
    // Opt-in for the rpg flight recorder. Default off ⇒ `RpgContext.trace` is unwired ⇒ zero-cost +
    // byte-identical turns. `on` wires the per-process ring recorder read host-only at /api/_debug/rpg/traces
    // (a test root sets it in its own record).
    RPG_TRACE: z.enum(ENV_SWITCH).default("off"),
    // TASK-24 wire-capture: opt-in for the provider-request-body recorder (the four-layer fidelity harness).
    // Default off ⇒ compose wires NO capture sink into the backends ⇒ zero-cost + byte-identical turns +
    // zero retained bytes. `on` wires the sink; the per-process ring is read host-only at
    // /api/_debug/wire/captures (a test root sets it in its own record). `scoped` wires the same sink and ring but
    // records only the turns an operator armed at /api/_debug/wire/capture/arm, for one connection or route.
    WIRE_CAPTURE: z.enum(["on", "scoped", "off"]).default("off"),
    // §D2/§D3 REPLY TAP: also record the literal RESPONSE bytes (head-capped, secret-scrubbed) on each capture
    // entry — the only way to read OpenRouter's `debug.echo_upstream_body` first frame, or to tell a
    // prose-less turn from a provider that returned nothing. A SEPARATE knob rather than a third value of
    // `WIRE_CAPTURE` on purpose: the request body is the operator's own prompt, while the reply is the MODEL'S
    // PROSE, which the outcome recorder deliberately never keeps ("METADATA ONLY … never the reply text",
    // `observability/debug/wire-capture.ts`) — so it must be independently off, never implied by the request
    // capture. Inert with `WIRE_CAPTURE=off` (no sink ⇒ no send boundary calls the recorder at all).
    WIRE_CAPTURE_REPLY: z.enum(ENV_SWITCH).default("off"),
    // The E2E-HARNESS SELF-STAMP. `on` is set ONLY by the Playwright webServer env (tests/e2e/support/modes.ts)
    // when the harness boots a stack it owns; it makes `/healthz` report `harness:true` so the e2e globalSetup
    // can PROVE the origin it is about to seed is a throwaway harness stack and not the operator's dev stack
    // (tests/e2e/support/target-guard.ts). Never set in dev or prod — the stamp's whole value is that a stack a
    // human started does NOT carry it.
    // ONE behavior rides it (the forced-first-run redesign): together with `DEV_SEED` it enables
    // the default-persona seeder's AUTO-CREATE arm, so a harness stack never lands a spec on the blocking
    // first-run persona ask. It stays a self-stamp otherwise (`/healthz`), and nothing else branches on it.
    E2E_HARNESS: z.enum(ENV_SWITCH).default("off"),
    // The harness's opt-out of the persona AUTO-CREATE arm, per account: a comma list of handles that must meet the
    // real first-run ask. It can only SUBTRACT from the harness's arm (see `personaAutoSeedAdmits`), so on a
    // stack without `E2E_HARNESS=on` or `DEV_SEED=on` it changes nothing and no value of it can turn the auto-seed on.
    E2E_FIRST_RUN_ASK_HANDLES: z.string().optional(),
    // The DEV-STACK SEED stamp — the dev twin of `E2E_HARNESS` for automation-started stacks. `on` is set by
    // the stack tool's dev pins (host export wins, so `DEV_SEED=off pnpm stack restart` rehearses a REAL first
    // sign-in). It enables the default-persona seeder's auto-create arm: without it every dev DB regen would
    // greet the operator with the forced first-run persona dialog, which is exactly the constraint that kept
    // the forced ask from shipping. Default off ⇒ a real deployment ASKS (D107's zero-personas trigger holds).
    // Deliberately NOT a `NODE_ENV` inference: this repo's env law is explicit natures, and "is this a dev
    // stack" is not the same question as "is this a development build".
    DEV_SEED: z.enum(ENV_SWITCH).default("off"),
    // The operator switch for the user seed (D263): `off` gives no account the shipped characters, persona or
    // roster presets and records nothing in the seed ledger, so turning it back on seeds what was withheld.
    SEED_CONTENT: z.enum(ENV_SWITCH).default("on"),
    // The container image's self-declaration (`ENV ORB_CONTAINER=true` in the Dockerfile), joined with the runtime's
    // marker files (`HostFacts.containerMarker`) into `INSTALL_KIND`. It picks the fix text operator-facing refusals
    // name, and keeps the random container host name out of the Host allowlist. Never set it on bare metal.
    ORB_CONTAINER: envBool(false),

    // THE DATA ROOT (`foundation/data-layout` holds the tree). Every slot key below that is unset derives
    // its path from here, and the slots with no key of their own (backups, secrets, variants, reports) only
    // ever live under it — so "copy DATA_DIR except cache/" is the whole backup rule. cwd-relative by default
    // (a prod launch runs at the repo root — buildProdSpawnPlan sets cwd); the container exports /app/data.
    DATA_DIR: z.string().min(1).default(DEFAULT_DATA_DIR),
    // The db, under `<DATA_DIR>/db/` unless set: a `file:` URL, or `:memory:`. It points a run at its own database
    // file (the e2e modes and the corpus fixture pin one). An explicit value is left where it is by the layout
    // migration. Stray whitespace is refused because SQLite opens a new empty database under the padded name, and
    // no refusal echoes the value.
    DATABASE_URL: z
      .string()
      .min(1)
      .refine((url) => url === url.trim(), "DATABASE_URL has leading or trailing whitespace. Remove it.")
      .refine((url) => databasePath(url) !== undefined, "DATABASE_URL must be a file: URL or :memory:, such as file:./data/db/orbweaver.db.")
      .optional(),
    // Legacy root entries (`import-reports`, `variants`, ...) the layout migration leaves where they are,
    // comma-separated: the way out when a target cannot take an entry no slot key keeps (a mount point at
    // `reports/`). The refusal that needs it names the entry and this key.
    DATA_LAYOUT_SKIP: z.string().default(""),
    // The built client bundle (`vite build` output) the SPA registrar serves in prod. cwd-relative like
    // DATA_DIR. Missing bundle: prod boot-fatal, dev skipped.
    CLIENT_DIST_DIR: z.string().min(1).default("./packages/client/dist"),
    // Content-addressed asset blob root (card PNGs, avatars); the DB holds metadata, bytes live here.
    // `<DATA_DIR>/assets` unless set.
    ASSETS_DIR: z.string().min(1).optional(),
    // Where the in-process local-light tier (transformers.js/ONNX — the GPU-less box's embed/rerank/
    // imageEmbed/background-removal) downloads and keeps its model weights: `<DATA_DIR>/cache/models/
    // transformers` unless set. It MUST be under a writable data root: transformers.js's own default is
    // `node_modules/@huggingface/transformers/.cache/`, which (a) is on the READ-ONLY rootfs in the
    // container, so the first download fails and local-light is dead for exactly the audience it exists
    // for, and (b) on bare metal puts multi-GB weights inside node_modules, where every `pnpm install`
    // throws them away.
    LOCAL_LIGHT_CACHE_DIR: z.string().min(1).optional(),
    // This budgets native threads only; tokenization and other auxiliary work have no CPU-time quota.
    LOCAL_LIGHT_CPU_PERCENT: z.coerce.number().optional().pipe(localLightCpuPercentSchema),
    // The CPUs the thread budget starts from and the directory its `/proc` and `/sys/fs/cgroup` reads resolve under. Unset,
    // the worker reads the host it runs on: the CPUs the process may use and the real cgroup tree.
    LOCAL_LIGHT_CPU_COUNT: z.coerce.number().int().positive().optional(),
    LOCAL_LIGHT_CGROUP_ROOT: z.string().min(1).optional(),
    // The device the models load on, in the library's own vocabulary; a load that fails there retries once on the CPU, and
    // a name outside that vocabulary refuses the boot. Unset, the CPU.
    LOCAL_LIGHT_DEVICE: localLightDeviceSchema.optional(),
    // `on` warms the local-light weights in the background just after the listener binds. Owner ruling: OFF by
    // default, so a first start downloads nothing it does not need; the built-in search and rerank models download on
    // the first search, which shows a downloading status meanwhile (`createSearchModelReadiness`,
    // packages/server/src/entry/boot/local-light-prefetch.ts).
    LOCAL_LIGHT_PREFETCH: z.enum(ENV_SWITCH).default("off"),
    // `on` keeps a dedicated query worker beside the shared local-light worker, so a search's query embed never waits for an
    // indexing call to finish. It holds a second copy of the encoder in memory (packages/inference/src/backends/local-light/worker-cache.ts
    // states the measured cost). `off` runs every call on the shared worker, for a host that cannot spare the memory.
    LOCAL_LIGHT_QUERY_WORKER: localLightQueryWorkerSchema,
    // The ONNX weight quantization the local-light EMBED/imageEmbed encoder loads (jinaai/jina-clip-v2).
    // Owner ruling: the default is `q8`, not fp32. The published artifact sizes the
    // prefetch lane measured:
    //     fp32 3.455 GB · fp16 1.73 GB · q4 1.42 GB · q8 874 MB · q4f16 861 MB
    // fp32 is a 3.5 GB download and ~3.5 GB resident on exactly the GPU-less box this tier exists for, for
    // a retrieval quality difference int8 barely moves; `q8` makes the tier usable. fp32 stays SELECTABLE
    // here for anyone who wants the reference vectors back.
    //
    // CHANGING THIS RE-INDEXES. A re-quantised encoder is a DIFFERENT VECTOR SPACE, so the dtype is part of
    // the embedding's model identity — the `(model, dim)` space tag every vector row carries becomes
    // `jinaai/jina-clip-v2@<dtype>` (`embedSpaceOf` in `@orb/contracts/inference`, the one derivation). Flipping this knob therefore makes every stored
    // local-light vector a stale space, which the re-embed sweeps already act on: the new generation is
    // written additively and the promotion transaction retires every older one (`domain/embeddings/
    // persistence/space-state.ts:retiredVectorStatements`) — never a silent mix of two spaces.
    //
    // The vocabulary is the FIVE dtypes jina-clip-v2 actually publishes an ONNX file for, not the whole
    // transformers.js `DataType` union: a knob that admits a dtype with no artifact is a knob that bricks
    // embeddings at first use. `auto` is deliberately absent too — it resolves per-device, which would make
    // the space tag name a dtype that is not necessarily the one on disk. Membership in the lib's union is
    // pinned at the one consuming site (model-cache.ts assigns this to `DataType`).
    LOCAL_LIGHT_EMBED_DTYPE: z.enum(LOCAL_LIGHT_EMBED_DTYPES).default(LOCAL_LIGHT_EMBED_DTYPE_DEFAULT),
    // The controlled root the bundle-import extractor stages its per-upload dir under (a portability zip
    // decompresses to disk, not RAM). Unset ⇒ `<DATA_DIR>/cache/import-staging`, deliberately NOT the OS
    // temp dir: a shared world-listable namespace lets any other local process read an unconsumed upload's
    // bytes. Whatever the root, each upload stages under a PER-OWNER subdir of it — the handle is a
    // name, never a capability.
    IMPORT_STAGING_DIR: z.string().min(1).optional(),
    // The staged ST profile snapshot the `import-st` workload reads (one subdir per ST user profile, each
    // with characters/chats/settings.json/User Avatars). Unset ⇒ repo-root `.st-data`.
    ST_PROFILE_DIR: z.string().min(1).optional(),
    // The PER-USER runtime-state root (inference program §8.4-2): `<USER_RUNTIME_DIR>/<ownerId>/claude/` is the
    // `CLAUDE_CONFIG_DIR` every agent-sdk spawn for that user sets, so the bundled runtime's own writable state
    // (history, statsig, its settings) lives per user and never in a process-wide dir or `~/.claude`.
    // `<DATA_DIR>/users` unless set.
    USER_RUNTIME_DIR: z.string().min(1).optional(),
    // GOVERNANCE (inference program F12): the env FLOOR of `AppSettings.privateEndpointAllowlist` — the
    // private/loopback hosts and CIDRs an `auth: endpoint` connection may dial, comma-separated. Per DEPLOYMENT,
    // never per principal. Unset ⇒ born `127.0.0.1,::1` under `AUTH_MODE=single-user` (one human, one box) and
    // EMPTY on a multi-user install (hosted providers only) — the DB override wins either way.
    PRIVATE_ENDPOINT_ALLOWLIST: z.string().optional(),

    // Cross-chat corpus auto-indexing: embed completed raw-message blocks into the search corpus in the
    // background, post-turn. "false" pauses it to offload the GPU.
    CORPUS_AUTOINDEX: envBool(true),

    DEFAULT_USER_HANDLE: z.string().min(1).default("owner"),
    // single-user (default, no SSO) | local (app-stored password, cookie/BFF sessions) | forward-header
    // (proxy forward-auth) | oidc (the app is an OIDC client, cookie/BFF sessions).
    AUTH_MODE: authModeSchema.default("single-user"),
    // What an un-credentialed request gets: deny → 401; owner → the owner, gated on a LOOPBACK TCP peer
    // (the unspoofable socket, NOT the client `Host`). OPTIONAL in the SCHEMA and resolved by
    // MODE in the `.transform` below (`AUTH_MODE_DEFAULT_FALLBACK`): unset ⇒ `owner` under
    // `single-user` (its only credential) and `deny` under every SSO mode. `undefined` here therefore means
    // "the operator said nothing", which is exactly the distinction the two refusals below need — they judge
    // the EXPLICIT value, so an implicit `owner` can never exist outside `single-user`. In production an SSO
    // mode with an explicit `owner` is BOOT-FATAL unless AUTH_BREAK_GLASS=true (see the superRefine): behind
    // a same-host reverse proxy every request arrives on a loopback socket, which would mint owner for
    // everyone and bypass SSO. READ AFTER THE PARSE, `env.AUTH_FALLBACK` is always the RESOLVED literal.
    AUTH_FALLBACK: z.enum(AUTH_FALLBACKS).optional(),
    // BREAK-GLASS: deliberately permit the loopback-owner fallback in an otherwise-fatal prod SSO deploy (see
    // AUTH_FALLBACK). Default false (accepts only `true`/`false`, the house envBool vocabulary — `1`/`on` are
    // a loud boot refusal). `true` is the operator's acknowledgment for an on-box recovery session (SSH +
    // loopback curl); it unlocks the boot guard but does NOT itself enable the fallback — set AUTH_FALLBACK=owner
    // too. Revert both when recovery is done. Lifecycle logs a loud SECURITY warning while it is on.
    AUTH_BREAK_GLASS: envBool(false),
    // docs/law/container-deployment-security.md: the documented, NON-DEFAULT opt-in that widens
    // the owner fallback's peer set beyond loopback: a comma CIDR list (v4/v6) whose peers are admitted IN
    // ADDITION to loopback. Unset (the default) is byte-identical to the loopback-only rule. It exists because
    // a container's published port never delivers a loopback peer, so `single-user` — whose ONLY credential is
    // that fallback — 401s every browser request in docker. READ `fallback-peers.ts` BEFORE SETTING IT: under
    // docker NAT this names a SOCKET, not a machine, and a port published on all interfaces turns "the bridge
    // range" into "the internet". LAUNCH-ONLY (a `.env` pin is boot-fatal, above) and refused beside
    // AUTH_BREAK_GLASS. Inert unless AUTH_FALLBACK=owner, so the prod SSO boot guard still governs it; read after the
    // parse, it is unset unless the resolved AUTH_FALLBACK is owner.
    AUTH_FALLBACK_TRUSTED_PEERS: z.string().optional(),
    // Extra CIDR ranges added to the built-in private set for the EGRESS/SSRF belt (infra/network/egress.ts).
    // NOT the auth fallback (that gates on the loopback peer only) and NOT the ingress trusted-proxy
    // gate (FORWARD_AUTH_TRUSTED_PROXIES owns that).
    TRUSTED_PRIVATE_RANGES: z.string().optional(),

    // Seeds the owner account's password on first boot (idempotent after). Required in local mode.
    LOCAL_INITIAL_PASSWORD: z.string().min(MIN_PASSWORD_LENGTH).optional(),

    // Required to enable the unsigned trusted-header path. Unset ⇒ that path is fail-closed (raw identity
    // headers are rejected). The signed-JWT path reads FORWARD_AUTH_JWKS instead. Parsed here, once: the
    // unsigned path and every forwarded-header read (`X-Forwarded-For`, `-Host`, `-Proto`) take this one list,
    // so they cannot disagree about whose headers the server believes.
    FORWARD_AUTH_TRUSTED_PROXIES: commaList,
    FORWARD_AUTH_USER_HEADER: z.string().min(1).optional(),
    FORWARD_AUTH_GROUPS_HEADER: z.string().min(1).optional(),
    FORWARD_AUTH_UID_HEADER: z.string().min(1).optional(),
    FORWARD_AUTH_EMAIL_HEADER: z.string().min(1).optional(),

    // A request from outside this comma CIDR list (and outside loopback) gets a 403 before any auth runs.
    IP_ALLOWLIST: z.string().optional(),
    // The names this server answers to, beyond localhost and IP addresses (always allowed): a comma list, where a
    // leading dot admits the name and every subdomain. The OIDC_REDIRECT_URIS hosts are added on their own. Any
    // other `Host` is refused before auth, which is what stops a DNS-rebinding page (`allowed-hosts.ts`). A
    // malformed entry is refused at parse, naming it.
    ALLOWED_HOSTS: z.string().optional(),
    // The relay to start at boot (`pnpm start --share` sets `quick`); unset starts none. The relay refuses under
    // single-user and forward-header, in a container, and while the owner is unclaimed; the first-run claim starts it.
    SHARE_RELAY: shareRelayKindSchema.optional(),

    // Blocks outbound HTTP to private/loopback/link-local IPs via the global undici dispatcher.
    EGRESS_FIREWALL: envBool(true),
    EGRESS_ALLOWLIST: z.string().optional(),

    // An identity whose groups contains OWNER_GROUP, or whose handle is in OWNER_HANDLES, provisions as
    // the owner. OWNER_HANDLES unset ⇒ [DEFAULT_USER_HANDLE].
    OWNER_GROUP: z.string().min(1).optional(),
    // Exactly one handle. A multi-handle comma-list is boot-fatal (the box has a single owner).
    OWNER_HANDLES: z.string().optional(),
    // OIDC_ADMIN_GROUPS: CSV of IdP groups that grant admin. OIDC_ALLOWED_GROUPS: CSV login-access gate —
    // an authenticated user in none of these groups is denied login. Unset ⇒ all users allowed.
    OIDC_ADMIN_GROUPS: z.string().optional(),
    OIDC_ALLOWED_GROUPS: z.string().optional(),
    // Legacy role rederivation accepts trimmed true/1/yes, case-insensitively; sessions owns that normalization.
    RE_DERIVE_ROLE_ON_LOGIN: z.string().optional(),

    // Verify a forwarded JWT against FORWARD_AUTH_JWKS. With FORWARD_AUTH_JWKS set, a request with no JWT that presents an
    // identity is refused (D339); with it unset, such a request takes the unsigned trusted-proxy path.
    FORWARD_AUTH_VERIFY_JWT: envBool(true),
    // The proxy's signing keys: an https URL or a JWKS JSON literal. Unset, every forwarded JWT is refused.
    FORWARD_AUTH_JWKS: operatorJwksSchema.optional(),
    // Both required with FORWARD_AUTH_JWKS: a token the same provider signed for another application must not sign in here.
    FORWARD_AUTH_JWT_ISSUER: blankIsUnset,
    FORWARD_AUTH_JWT_AUDIENCE: blankIsUnset,

    // 32 random bytes for AES-256-GCM (hex or base64). Unset ⇒ `<DATA_DIR>/secrets/credentials_key` is
    // generated on first boot and reused (`infra/crypto/key.ts`); an explicit value always wins.
    [CREDENTIALS_KEY_ENV]: z.string().optional(),

    // Required iff AUTH_MODE=oidc. OIDC_REDIRECT_URIS is a comma-list allowlist of the full callback URLs;
    // the login route derives the callback from the request origin and accepts it only on exact match.
    OIDC_ISSUER: z.url().optional(),
    OIDC_CLIENT_ID: z.string().min(1).optional(),
    OIDC_CLIENT_SECRET: z.string().min(1).optional(),
    OIDC_REDIRECT_URIS: z.string().min(1).optional(),
    // A8 — the human-facing IdP name shown on the login surface's "Continue with {name}" button. Served on
    // /api/auth/config; default is generic so an un-branded oidc box still reads sensibly.
    OIDC_PROVIDER_NAME: z.string().min(1).default("your identity provider"),
    // Provider-agnostic claim/scope mapping; defaults are authentik's shape. A claim name may be a
    // dot-path (e.g. user.memberOf) for nested claims.
    OIDC_SCOPES: z.string().min(1).default("openid profile email"),
    OIDC_USERNAME_CLAIM: z.string().min(1).default("preferred_username"),
    OIDC_UID_CLAIM: z.string().min(1).default("sub"),
    OIDC_GROUPS_CLAIM: z.string().min(1).default("groups"),
    OIDC_EMAIL_CLAIM: z.string().min(1).default("email"),
    // A4 — the groups-claim VALUE separator. An authentik property mapping may emit groups as a single
    // separator-joined string instead of a JSON array; `identityFromClaims` splits on this (default ';',
    // matching OpenWebUI's OAUTH_GROUPS_SEPARATOR). A single string with no separator is one group. Without
    // this, a ';'-joined mapping silently yields [] — which under OIDC_ALLOWED_GROUPS denies EVERY login.
    OIDC_GROUPS_SEPARATOR: z.string().min(1).default(";"),
    // A1 — OIDC JIT-provisioning switch. DEFAULT OFF (owner-ruled deny-by-default): when off, a first-login
    // OIDC identity that has NO existing users row (a NEW account) is refused — the box admits only identities
    // an admin already provisioned, plus the box owner by policy (never a "signup"). Distinct from
    // OIDC_ALLOWED_GROUPS, which gates WHO (new or existing) may log in; this gates WHETHER new rows appear at
    // all. SCOPE: gates OIDC JIT ONLY. forward-header provisioning is governed by the trusted proxy (which
    // already gated who reaches the app), never by this knob — the decision is resolved per-mode at the caller
    // and passed into the mode-agnostic `provisionIdentity` verb (ruled).
    // UPGRADE CONSEQUENCE (owner-accepted): an OIDC deployment that relies on first-login JIT stops creating
    // accounts until OIDC_SIGNUP=on is set.
    OIDC_SIGNUP: envBool(false),
    // A2 — approval queue. DEFAULT OFF; when on, a first-time (non-owner) SSO user provisions `enabled:false`
    // and cannot sign in until an admin enables the account (Settings → Admin → Approvals). NOT a new role:
    // `validate` + the SSO callback already refuse a disabled row, so the enforcement already exists. The box
    // owner is never gated (it would lock the box out of itself).
    OIDC_REQUIRE_APPROVAL: envBool(false),
    // A5 — the RP back-channel logout endpoint (POST /api/auth/oidc/backchannel-logout). DEFAULT OFF; when on
    // the endpoint validates the IdP's signed `logout_token` against the issuer JWKS and revokes every session
    // row for the matching subject. No Redis dependency (unlike OpenWebUI, which degrades to a no-op without it).
    OIDC_BACKCHANNEL_LOGOUT: envBool(false),
    // HMAC-peppers the session tokenHash so a DB leak alone can't forge a session. Unset ⇒
    // `<DATA_DIR>/secrets/session_secret` is generated on first boot and reused (`infra/crypto/key.ts`); an
    // explicit value wins.
    [SESSION_SECRET_ENV]: z.string().min(MIN_SESSION_SECRET_CHARS).optional(),
    // The session cookie's transport (Secure `__Host-` over https, the insecure name over plain http) is
    // decided per request by `infra/auth/transport.ts`; there is no knob. An old `SESSION_COOKIE_INSECURE` line
    // is an unknown key, which zod strips, so it is inert.

    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(RATE_LIMIT_WINDOW_MS_DEFAULT),
    RATE_LIMIT_AI_TURN: z.coerce.number().int().positive().default(RATE_LIMIT_AI_TURN_DEFAULT),
    RATE_LIMIT_PUBLIC_IP: z.coerce.number().int().positive().default(RATE_LIMIT_PUBLIC_IP_DEFAULT),
    RATE_LIMIT_AUTHED: z.coerce.number().int().positive().default(RATE_LIMIT_AUTHED_DEFAULT),
    RATE_LIMIT_LOGIN: z.coerce.number().int().positive().default(RATE_LIMIT_LOGIN_DEFAULT),
  })
  .strip();

type EnvObject = z.output<typeof envObjectSchema>;

// The keys the resolution step rewrites to their effective value, and the layout it adds.
interface ResolvedFields {
  readonly AUTH_FALLBACK: ReturnType<typeof resolveAuthFallback>;
  readonly DATABASE_URL: DataLayout["databaseUrl"];
  readonly ASSETS_DIR: DataLayout["assets"];
  readonly LOCAL_LIGHT_CACHE_DIR: DataLayout["models"];
  readonly USER_RUNTIME_DIR: DataLayout["users"];
  readonly IMPORT_STAGING_DIR: DataLayout["importStaging"];
  readonly DATA_LAYOUT: DataLayout;
  /** The image's declaration joined with the machine's container marker. */
  readonly INSTALL_KIND: InstallKind;
  /** The machine's own name, as the process reader saw it. */
  readonly MACHINE_HOSTNAME: string;
  /** The bundled `claude` runtime the agent-sdk wire launches, or `null` on a host without it. */
  readonly CLAUDE_EXECUTABLE: string | null;
}
type ResolvedEnv = Omit<EnvObject, keyof ResolvedFields> & ResolvedFields;

/** What only the machine knows. The process reader (`../index.ts`) reads each; a test root states them. */
export interface HostFacts {
  /** A container runtime's marker file exists (`CONTAINER_MARKER_FILES`). */
  readonly containerMarker: boolean;
  readonly hostname: string;
  /** The path of the bundled `claude` runtime, `null` on a host without it: every agent-sdk row then reads `runtime-missing`. */
  readonly claudeExecutable: string | null;
}

/** Everything one parse reads: the raw environment, the keys a loaded `.env` FILE declared (an input with no file
 *  passes an empty set), the machine's facts, and the reader for `<KEY>_FILE` secrets. */
export interface EnvParseInput {
  readonly source: Readonly<Record<string, string | undefined>>;
  readonly envFileKeys: ReadonlySet<string>;
  readonly host: HostFacts;
  /** Reads a secret file as UTF-8 text; throws when the file cannot be read. */
  readonly readFile: (path: string) => string;
}

function installKindOf(val: EnvObject, host: HostFacts): InstallKind {
  return val.ORB_CONTAINER || host.containerMarker ? "container" : "bare-metal";
}

/** The signed path skips the trusted-proxy gate, so the issuer and audience are what tie a token to this application. */
function refuseUnboundSignedPath(val: EnvObject, ctx: z.RefinementCtx): void {
  if (val.AUTH_MODE !== "forward-header" || !val.FORWARD_AUTH_VERIFY_JWT || val.FORWARD_AUTH_JWKS === undefined) {
    return;
  }
  for (const key of FORWARD_SIGNED_REQUIRED_ENV) {
    if (val[key] === undefined) {
      ctx.addIssue({ code: "custom", path: [key], message: `${key} is required when FORWARD_AUTH_JWKS is set under AUTH_MODE=forward-header` });
    }
  }
}

/** The boot-fatal refusals. `envFileKeys` names the keys a loaded `.env` FILE declared (the launch-only refusal). */
function refineEnv(val: EnvObject, ctx: z.RefinementCtx, envFileKeys: ReadonlySet<string>, install: InstallKind): void {
  // Fail fast at boot if the selected mode lacks the credentials to run it — a misconfigured deploy must
  // not silently fall back to owner-on-the-public-FQDN. The per-mode requirement is a mapped-type Record
  // over AUTH_MODES (the string-union dispatch discipline), so a fifth mode fails `tsc` here instead of
  // silently requiring nothing.
  for (const key of AUTH_MODE_REQUIRED_ENV[val.AUTH_MODE]) {
    if (val[key] === undefined) {
      ctx.addIssue({
        code: "custom",
        path: [key],
        message: `${key} is required when AUTH_MODE=${val.AUTH_MODE}`,
      });
    }
  }
  refuseUnboundSignedPath(val, ctx);
  // The INCOHERENT PAIR — same fail-fast class as the two blocks above, for the same reason: a deploy
  // must never silently degrade. `single-user` has NO credential but the owner fallback (its resolver
  // always returns null — infra/auth/modes/single-user.ts), and `infra/auth/resolve` tests
  // `fallback === "owner"` BEFORE the mode's unconditional origin arm — so this combination
  // authenticates nobody and EVERY request 401s. Left unfenced it is a box that boots healthy and
  // serves no one, which is how it shipped as the container image's default env
  // (three docs asserting the knob was inert here). Scoped to the pair: `deny` stays the SSO modes' secure default.
  // The condition reads the DECLARED value, so it fires only on an operator who TYPED `deny` here — an
  // unset key resolves to `owner` under this mode (`AUTH_MODE_DEFAULT_FALLBACK`) and never reaches it.
  if (val.AUTH_MODE === "single-user" && val.AUTH_FALLBACK === "deny") {
    ctx.addIssue({
      code: "custom",
      path: [AUTH_FALLBACK_KEY],
      message:
        "AUTH_FALLBACK=deny with AUTH_MODE=single-user leaves NO way to authenticate — single-user's only credential IS the owner fallback. UNSET AUTH_FALLBACK (single-user resolves it to owner on its own), set it to owner explicitly, or pick an SSO mode (local/oidc/forward-header), where an unset AUTH_FALLBACK already resolves to the secure deny.",
    });
  }
  // THE SSO-FALLBACK LEAK (owner ruling) — same fail-fast class: a deploy must never
  // silently bypass SSO. In an SSO mode (anything but single-user) the loopback-peer owner fallback
  // (`ownerFallbackAllowed`, infra/auth/dispatch.ts) mints owner for any request arriving on a loopback
  // socket. That is exactly what a SAME-HOST reverse proxy produces: Caddy/nginx terminating on the box and
  // proxying to the app over 127.0.0.1 makes EVERY external user's request a loopback peer, so AUTH_FALLBACK=owner
  // would hand owner to the whole internet and OIDC/login would be bypassed for everyone. The signal is
  // `NODE_ENV==="production"`, chosen over two alternatives that are UNSOUND here:
  //   • a "behind a proxy" heuristic (FORWARD_AUTH_TRUSTED_PROXIES set, or an explicit flag) — forward-header-
  //     specific / usually unset under oidc / forgettable: a FALSE-NEGATIVE that leaves the hole open.
  //   • `bind.publicBind` (bind.ts) — DISQUALIFYING false-negative: a production app with `BIND_HOST=127.0.0.1`
  //     resolves `publicBind===false` (bind.ts), yet that is the EXACT hazard — a host-Caddy proxying to
  //     127.0.0.1 makes every external user a loopback peer while the app is loopback-bound. A publicBind gate
  //     would MISS the recommended "bind prod restrictively behind the proxy" topology. (It also false-HARMS:
  //     it would fatal a deliberate `ALLOW_DEV_PUBLIC_BIND` LAN-dev session, whose LAN-direct hits the peer
  //     gate already denies — no proxy in front — forcing deny and locking the dev owner out for no gain.)
  // Production is where the danger lives regardless of bind/topology; dev (NODE_ENV≠production, loopback-bound,
  // vite proxying over 127.0.0.1) is where AUTH_FALLBACK=owner is the legitimate frictionless auto-owner path,
  // and stays UNTOUCHED. The ONLY sanctioned prod exception is a deliberate on-box recovery session, opted into
  // with AUTH_BREAK_GLASS=true (which lifecycle then warns about loudly). Scoped to the leaky triple; `deny`
  // stays the SSO modes' secure prod default.
  //
  // OWNER RULING (the HELD discriminator decision): KEEP NODE_ENV, do NOT add a PUBLIC_DEPLOYMENT
  // flag. The ruling SURVIVES the launch-centralize consolidation — its INPUT changed: `pnpm start`
  // was removed, so BOTH supported prod launchers now route through `buildProdSpawnPlan`
  // (`tooling/src/stack/lib/spawn-plan.ts` — `env: {...inherited, NODE_ENV: "production", ...}`, in the spawn plan
  // itself, not just the status log): `pnpm stack up prod` (detached) and `pnpm stack up-fg prod`
  // (foreground). The discriminator bites on every real prod path even more cleanly than before; a second
  // flag would only be a source of disagreement. The one residual (a bare
  // hand-rolled `node entry/index.ts` that omits NODE_ENV, behind a loopback proxy, with default owner) is
  // ACCEPTED defense-in-depth risk, documented (docs/law/container-deployment-security.md), not guarded — the
  // supported launchers all set it, and the launch-only refusal makes the effective mode/fallback legible per launch.
  //
  // This reads the DECLARED value, and that is the whole safety argument for the conditional
  // default. An SSO mode's unset key resolves to `deny` (`AUTH_MODE_DEFAULT_FALLBACK`), so `owner` in an
  // SSO mode can ONLY come from an operator typing it — which is precisely what this refusal catches.
  // There is no path by which omission produces `owner` outside `single-user`.
  if (val.NODE_ENV === "production" && val.AUTH_MODE !== "single-user" && val.AUTH_FALLBACK === "owner" && !val.AUTH_BREAK_GLASS) {
    ctx.addIssue({
      code: "custom",
      path: [AUTH_FALLBACK_KEY],
      message: `AUTH_FALLBACK=owner with AUTH_MODE=${val.AUTH_MODE} in production is a SSO BYPASS: behind a same-host reverse proxy every request arrives on a loopback socket and the owner fallback would mint owner for everyone, bypassing SSO. UNSET AUTH_FALLBACK — every SSO mode resolves it to deny, the secure prod value (the owner logs in via SSO, seeded at boot) — or set deny explicitly. For a deliberate on-box recovery session ONLY, set AUTH_BREAK_GLASS=true to acknowledge the risk.`,
    });
  }
  // Owner ruling — AUTH_FALLBACK is a LAUNCH-TIME decision, NEVER a `.env` KEY, and this
  // makes the invariant IMPOSSIBLE to violate rather than merely discouraged (constitution §1: the apparatus
  // makes the shortcut impossible). The file loads with `override:true`, so a value in `.env` is forced into
  // EVERY launch from that dir — dev AND prod, every mode — which is a dev-lockout footgun (a prod-intended
  // `.env` run in dev, or an SSO mode + a pinned `deny`, kills dev's loopback auto-owner) and confusingly
  // collides downstream with the two prod fatals above. There is no legitimate `.env` pin: the
  // per-mode default (`AUTH_MODE_DEFAULT_FALLBACK`) is already the value each mode wants — `owner` under
  // `single-user`, `deny` under every SSO mode — so a pin can only either restate it (deletable at zero
  // cost) or invert it for every launch from this directory at once. Same fail-fast family as the two
  // blocks above.
  // GENERALIZED: the rule is now a TABLE (`LAUNCH_ONLY_ENV_KEYS`) rather than one predicate, because
  // `AUTH_FALLBACK_TRUSTED_PEERS` is launch-only for the same reason with a different consequence — each
  // key carries its own operator sentence, and a third knob is a row, not a second copy of this block.
  refuseLaunchOnlyEnvFileKeys(ctx, install === "container", envFileKeys);
  // THE WIDENED FALLBACK PEER SET × BREAK-GLASS (docs/law/container-deployment-security.md).
  // Same fail-fast family as the blocks above, and the one combination the widening may never enter.
  // `AUTH_BREAK_GLASS=true` exists to unlock ONE thing: a brief, on-box, proxy-off recovery session in an
  // otherwise-fatal prod SSO deploy (§4 Break-glass). `AUTH_FALLBACK_TRUSTED_PEERS` widens exactly the
  // "on-box" half of that sentence — together they hand every peer in the named ranges the owner of a
  // production SSO box with no credential, which is the loopback hole at network scale behind a flag whose own
  // documentation promises the opposite. The recovery procedure does not need the widening: it is run from
  // an on-box shell over the loopback listener, which the unwidened gate already admits.
  // Unlike the two refusals above, this one judges the RESOLVED value: `resolveOwnerFallbackPeers` asks
  // whether the widening is live, which is a fact about the running box, not about what the operator typed.
  if (
    val.AUTH_BREAK_GLASS &&
    resolveOwnerFallbackPeers({
      authFallback: resolveAuthFallback(val.AUTH_MODE, val.AUTH_FALLBACK),
      trustedPeers: val.AUTH_FALLBACK_TRUSTED_PEERS,
    }).ranges.length > 0
  ) {
    ctx.addIssue({
      code: "custom",
      path: [AUTH_FALLBACK_TRUSTED_PEERS_KEY],
      message:
        "AUTH_FALLBACK_TRUSTED_PEERS must not be combined with AUTH_BREAK_GLASS — break-glass is the brief ON-BOX recovery door (run it from a shell on the box, over the loopback listener, with the front proxy stopped). Widening its peer set hands every listed peer the owner of a production SSO deployment with no credential. Unset one of the two.",
    });
  }
  // THE DEPLOY-MODE INVARIANT (PROD-LEAK) — same fail-fast class again: a NON-PRODUCTION build
  // may not be bound where an untrusted network reaches it. Refusing at PARSE (rather than at the bind
  // site) is what makes the state unrepresentable: no code path can hold an `env` that says
  // "development + public interface", or "single-user + public interface" without a declared peer set. The
  // rule itself lives in ONE home — `bind.ts::resolveBindPosture`, which `entry/lifecycle` also calls for
  // the host it actually binds — so the refusal and the bind can never disagree.
  const bind = resolveBindPosture({
    nodeEnv: val.NODE_ENV,
    authMode: val.AUTH_MODE,
    bindHost: val.BIND_HOST,
    allowDevPublicBind: val.ALLOW_DEV_PUBLIC_BIND,
    ownerPeersDeclared: parseOwnerFallbackTrustedPeers(val.AUTH_FALLBACK_TRUSTED_PEERS).length > 0,
    inContainer: install === "container",
  });
  if (bind.refusal !== null) {
    ctx.addIssue({ code: "custom", path: [BIND_HOST_KEY], message: bind.refusal });
  }
  // A malformed ALLOWED_HOSTS entry would match nothing, so the name the operator meant to allow would be refused
  // on every request with no hint why. Refuse it here, once per entry, naming it.
  for (const entry of parseAllowedHosts(val.ALLOWED_HOSTS).malformed) {
    ctx.addIssue({ code: "custom", path: [ALLOWED_HOSTS_KEY], message: allowedHostsEntryRefusal(entry) });
  }
  // An unreadable TRUSTED_PRIVATE_RANGES entry fences nothing, so the range the operator meant stays reachable
  // through the egress guard with no hint why. Refuse it here, once per entry, naming it.
  for (const entry of unreadableTrustedPrivateRanges(val.TRUSTED_PRIVATE_RANGES)) {
    const refusal = trustedPrivateRangeRefusal(entry);
    ctx.addIssue({ code: "custom", path: [refusal.key], message: refusal.message });
  }
  // The box has exactly one owner. A multi-handle list would seed >1 owner row and hit the DB unique
  // index as a raw violation later — fail fast here with a clear message instead.
  if (val.OWNER_HANDLES !== undefined) {
    const handles = val.OWNER_HANDLES.split(",")
      .map((handle) => handle.trim())
      .filter((handle) => handle.length > 0);
    if (handles.length > 1) {
      ctx.addIssue({
        code: "custom",
        path: [OWNER_HANDLES_KEY],
        message: `OWNER_HANDLES must name EXACTLY ONE owner (D17: the box has a single owner) — got ${handles.length}: ${handles.join(", ")}`,
      });
    }
  }
}

// THE ONE RESOLUTION STEP, and it runs AFTER every refusal above on purpose: the refusals need to know
// what the operator actually TYPED (an unset key is not a `deny` they chose), while every consumer of the
// record needs the EFFECTIVE value and must never re-derive it. Placing it here is what keeps
// `AUTH_FALLBACK` a `"owner" | "deny"` for the whole tree — `infra/auth/config`, the two posture inputs
// and `entry/lifecycle` all read it unchanged and no site branches on `undefined`. The data slots resolve
// the same way: every slot key reads as its EFFECTIVE path, and `DATA_LAYOUT` carries the whole tree for
// the slots that have no key of their own.
function resolveEnv(val: EnvObject, host: HostFacts): ResolvedEnv {
  const layout = resolveDataLayout(val);
  const fallback = resolveAuthFallback(val.AUTH_MODE, val.AUTH_FALLBACK);
  return {
    ...val,
    AUTH_FALLBACK: fallback,
    // The peer set widens only the owner fallback, so under `deny` it trusts no one. The container's env file declares
    // the bridge ranges for its `single-user` default, and `AUTH_MODE=local` alone must leave no peer trusted.
    AUTH_FALLBACK_TRUSTED_PEERS: fallback === "owner" ? val.AUTH_FALLBACK_TRUSTED_PEERS : undefined,
    DATABASE_URL: layout.databaseUrl,
    ASSETS_DIR: layout.assets,
    LOCAL_LIGHT_CACHE_DIR: layout.models,
    USER_RUNTIME_DIR: layout.users,
    IMPORT_STAGING_DIR: layout.importStaging,
    DATA_LAYOUT: layout,
    INSTALL_KIND: installKindOf(val, host),
    MACHINE_HOSTNAME: host.hostname,
    CLAUDE_EXECUTABLE: host.claudeExecutable,
  };
}

/** The parsed env record: every key at its effective value, plus the resolved `DATA_LAYOUT`. */
export type Env = Readonly<ResolvedEnv>;

/** A key the env schema reads. `DATA_LAYOUT`, `INSTALL_KIND`, `MACHINE_HOSTNAME` and `CLAUDE_EXECUTABLE` are derived by
 *  the parse, so they are no keys. */
export type EnvKey = keyof z.input<typeof envObjectSchema>;

/** Every key the env schema reads, derived from the schema so a new key joins it. */
export const ENV_KEYS: readonly EnvKey[] = envObjectSchema.keyof().options;

// Each set name grouped under its {@link envNameKey}.
function spellingsOf(names: Iterable<string>): Map<string, string[]> {
  const byKey = new Map<string, string[]>();
  for (const name of names) {
    byKey.set(envNameKey(name), [...(byKey.get(envNameKey(name)) ?? []), name]);
  }
  return byKey;
}

// The parse reads a name in any letter case on every platform, because Windows does and the scrub drops it in any
// case: a Windows `database_url` is the database URL. Two spellings of one name, which only a case-sensitive platform
// or a `.env` file can hold, are refused rather than one chosen; the message names the spellings, never a value.
function underSchemaNames(source: EnvParseInput["source"], envFileKeys: ReadonlySet<string>): Record<string, string | undefined> {
  const present = spellingsOf(Object.keys(source).filter((name) => source[name] !== undefined));
  const declared = spellingsOf(envFileKeys);
  const issues = PARSED_ENV_NAMES.flatMap((name) => {
    const inEnv = present.get(envNameKey(name)) ?? [];
    const inFile = declared.get(envNameKey(name)) ?? [];
    return [
      ...(inEnv.length > 1 ? [`${inEnv.join(" and ")} both set ${name}; keep one spelling.`] : []),
      ...(inFile.length > 1 ? [`.env declares ${name} as ${inFile.join(" and ")}; keep one line.`] : []),
    ].map((message) => ({ code: "custom" as const, path: [name], message }));
  });
  if (issues.length > 0) {
    throw new EnvRefusedError(new z.ZodError(issues));
  }
  const input = { ...source };
  for (const name of PARSED_ENV_NAMES) {
    const [spelling] = present.get(envNameKey(name)) ?? [];
    if (spelling !== undefined && spelling !== name) {
      input[name] = source[spelling];
    }
  }
  return input;
}

/** Parse a raw env input the way boot parses the process: each name in any letter case, `<KEY>_FILE` secrets read in,
 *  then the schema.
 *  @throws EnvRefusedError naming each refused key, or an unreadable secret file. */
export function parseEnv({ source, envFileKeys, host, readFile }: EnvParseInput): Env {
  const input = underSchemaNames(source, envFileKeys);
  for (const key of APP_SECRET_ENV_KEYS) {
    const fileKey = secretFileEnvName(key);
    const file = input[fileKey];
    const current = readOwnKey(input, key);
    if ((current !== undefined && current.length > 0) || file === undefined || file.length === 0) {
      continue;
    }
    let value: string;
    try {
      value = trimEndWhile(readFile(file), "\r\n");
    } catch (err) {
      throw new EnvRefusedError(
        new z.ZodError([{ code: "custom", path: [fileKey], message: "The named secret file is unreadable; check its path and permissions." }]),
        { cause: err },
      );
    }
    input[key] = value === "" ? undefined : value;
  }
  const parsed = envObjectSchema
    .superRefine((val, ctx) => {
      refineEnv(val, ctx, envFileKeys, installKindOf(val, host));
    })
    .transform((val) => resolveEnv(val, host))
    .safeParse(input);
  if (!parsed.success) {
    throw new EnvRefusedError(parsed.error);
  }
  return Object.freeze(parsed.data);
}

// A credential-shaped name: every provider key (`*_API_KEY`), the probe `*_PROBE_KEY` and `*_PROBE_TOKEN` families, and
// the app's own secrets. The shape is the rule, so a launcher or `.env` key that no code reads is still covered. It
// also drops a non-secret name of that shape with no notice, so a variable a child must read takes another suffix.
const SECRET_ENV_KEY_SHAPE = /(?:_SECRET|_KEY|_TOKEN|_PASSWORD)$/iu;

/** Whether `key` names a secret no child process may inherit: a credential-shaped name, or the database URL, which
 *  can carry a token. Any letter case matches, because Windows reads `database_url` as the same variable. */
export function isSecretEnvKey(key: string): boolean {
  return envNameKey(key) === envNameKey(DATABASE_URL_KEY) || SECRET_ENV_KEY_SHAPE.test(key);
}

// The agent SDK child's own keys (D8): its builder pins or refuses each, and no other child may inherit one.
const RESERVED_CLAUDE_KEYS: readonly string[] = RESERVED_CLAUDE_ENV_KEYS.map(envNameKey);

/** The names in `source` no child process outside the agent SDK may inherit: every secret {@link isSecretEnvKey}
 *  names and every reserved agent SDK key, in any letter case. Windows reads `claude_config_dir` as
 *  `CLAUDE_CONFIG_DIR`; where names are case-sensitive and both spellings exist, both are listed. */
export function childRefusedEnvNames(source: Readonly<Record<string, string | undefined>>): string[] {
  return Object.keys(source).filter((name) => isSecretEnvKey(name) || RESERVED_CLAUDE_KEYS.includes(envNameKey(name)));
}

/**
 * The environment a child process outside the agent SDK starts with: `source` without the names
 * {@link childRefusedEnvNames} lists, and without unset values.
 * @remarks Not an allowlist (the agent SDK and the plugin processes keep theirs): every other variable keeps the host's
 * own name and value, so `Path`, `SystemRoot`, `TEMP` and the locale reach the child as they reach a shell, and a
 * Windows child still starts.
 */
export function childEnvFrom(source: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const refused = new Set(childRefusedEnvNames(source));
  return Object.fromEntries(Object.entries(source).flatMap(([name, value]) => (value === undefined || refused.has(name) ? [] : [[name, value] as const])));
}

/** The schema's own secrets, which the parse also reads from `<KEY>_FILE`. */
export const APP_SECRET_ENV_KEYS: readonly EnvKey[] = ENV_KEYS.filter(isSecretEnvKey);

// Every name one parse reads: the schema's keys and each secret's `<KEY>_FILE`.
const PARSED_ENV_NAMES: readonly string[] = [...ENV_KEYS, ...APP_SECRET_ENV_KEYS.map(secretFileEnvName)];

/** The three stamps the persona auto-create policy reads. */
type PersonaSeedStamps = Pick<Env, "E2E_HARNESS" | "DEV_SEED" | "E2E_FIRST_RUN_ASK_HANDLES">;

/** Human-started stacks leave the first-run persona ask intact; only automation receives the default. An automation
 *  stack still leaves the ask intact for a handle named in `E2E_FIRST_RUN_ASK_HANDLES` (compared on the D257 key): the
 *  harness boots through the dev stack tool, which pins `DEV_SEED=on` as well, so the opt-out subtracts from both stamps. */
export function personaAutoSeedAdmits(stamps: PersonaSeedStamps, handle: Handle): boolean {
  const key = handleKey(handle);
  const asksFirstRun = (stamps.E2E_FIRST_RUN_ASK_HANDLES ?? "").split(",").some((entry) => handleKey(entry.trim()) === key);
  return !asksFirstRun && (stamps.E2E_HARNESS === "on" || stamps.DEV_SEED === "on");
}

/** The raw inputs the BIND posture resolver reads (the deploy-mode invariant). Same seam shape as
 *  `diagnosticsPostureInput`: the rule lives in `bind.ts`, and `entry/lifecycle` composes + logs. The parse has
 *  ALREADY refused any combination whose posture carries a refusal, so a caller here is guaranteed a bindable verdict. */
export function bindPostureInput(record: Env): BindPostureInput {
  return {
    nodeEnv: record.NODE_ENV,
    authMode: record.AUTH_MODE,
    bindHost: record.BIND_HOST,
    allowDevPublicBind: record.ALLOW_DEV_PUBLIC_BIND,
    ownerPeersDeclared: parseOwnerFallbackTrustedPeers(record.AUTH_FALLBACK_TRUSTED_PEERS).length > 0,
    inContainer: record.INSTALL_KIND === "container",
  };
}

/** The raw inputs the DIAGNOSTICS posture resolver reads — the three ops knobs that together decide who can
 *  look inside a running box and how much is there (`diagnostics.ts` holds the model). Same seam shape as
 *  `bindPostureInput`: `lifecycle` composes + logs. The TOKEN VALUE never leaves here — only whether one is set (`resolveDiagnosticsPosture` reduces it to a
 *  boolean immediately), so no caller of the posture can echo the secret. */
export function diagnosticsPostureInput(record: Env): DiagnosticsPostureInput {
  return { debugToken: record.DEBUG_TOKEN, ipAllowlist: record.IP_ALLOWLIST, wireCapture: record.WIRE_CAPTURE, rpgTrace: record.RPG_TRACE };
}

/** The raw inputs the OWNER-FALLBACK credential rule reads (`diagnostics.ts::resolveOwnerFallbackCredential`
 *  holds the rule and the WHY). Same seam shape as `bindPostureInput`: the HTTP composition composes it into the
 *  auth seam, which owns no copy of the rule. */
export function ownerFallbackCredentialInput(record: Env): OwnerFallbackCredentialInput {
  return { nodeEnv: record.NODE_ENV, authFallback: record.AUTH_FALLBACK, fallbackWidened: resolveOwnerFallbackPeers(ownerFallbackPeerInput(record)).widened };
}

/** The install shape, from the image's own declaration or the runtime's marker files. */
export function installKind(record: Env): InstallKind {
  return record.INSTALL_KIND;
}

/** The raw inputs the Host allowlist resolver reads (`allowed-hosts.ts` holds the grammar). The parse above has
 *  already refused a malformed `ALLOWED_HOSTS`; `entry/app.ts` resolves the names and mounts the request guard. */
export function allowedHostsInput(record: Env): AllowedHostsInput {
  return {
    allowedHosts: record.ALLOWED_HOSTS,
    oidcRedirectUris: record.OIDC_REDIRECT_URIS,
    machineHostname: machineHostnameFor(record.INSTALL_KIND === "container", record.MACHINE_HOSTNAME),
  };
}

/** The raw inputs the OWNER-FALLBACK PEER-SET resolver reads (`fallback-peers.ts` holds the rule, the hazard
 *  and the standing warning). Same seam shape as `bindPostureInput`: `entry/lifecycle` composes + logs, and
 *  `infra/auth/config` reads the same record into `AuthConfig`. */
export function ownerFallbackPeerInput(record: Env): OwnerFallbackPeerInput {
  return { authFallback: record.AUTH_FALLBACK, trustedPeers: record.AUTH_FALLBACK_TRUSTED_PEERS };
}
