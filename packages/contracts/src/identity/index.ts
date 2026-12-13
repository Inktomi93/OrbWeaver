// Global roles, identity and admin user wire views. DAG root: kit-only, no sibling contracts node.
// Identity resolves once at the entry seam into one immutable Principal; ResolvedIdentity is pre-row.
//
// WHAT A ROLE MEANS IS ENCODED HERE ONCE (Spine-Identity-and-Auth.md invariant 6, D121(A)): `isHostRole` and
// `userRoleSatisfies` are pure predicates over the closed role tuples, read by the `can()` kernel, the projection and
// roster homes, and client display labels. They take no principal and no resource and decide nothing: whether a caller
// may act is the kernel's decision alone, and a client display read is never an authorization.
//
// VOCABULARY: `ChatResource.membership` is not `ChatResource.roster` — the field holds one `{role}` value,
// not a list, and `roster` reads as one. `roster` is RESERVED for the saved TEMPLATE concept
// (`rosterPreset`, "Rosters") and never names this one.

import type { AdmittedFunder, ExternalId, Handle, UserId } from "@orb/kit/ids";
import { brandedId, castId } from "@orb/kit/ids";
import type { ParticipantRole } from "@orb/kit/message-author";
import { PARTICIPANT_ROLES } from "@orb/kit/message-author";
import { z } from "zod";
import type { ParticipantRoleState, UserRoleState } from "./role-data.ts";

export type { ParticipantRoleState, UserRoleState } from "./role-data.ts";

// The global-authz axis. `owner` = the box owner (sole max-pro-sub/wallet holder; immutable; exactly one);
// `admin` = delegated administrator; `user` = normal. The one home every gating domain derives from.
export const USER_ROLES = ["owner", "admin", "user"] as const;
export type UserRole = (typeof USER_ROLES)[number];
export const userRoleSchema = z.enum(USER_ROLES) satisfies z.ZodType<UserRole>;

// Principal-KIND axis (D60). A tuple, never an `isAgent` boolean, so another flavor is a member here rather
// than an `if`-branch at every reader. An `agent` row is a buddy's principal: owned by its human, loginless, and
// never a `Principal` (the `users_agent_shape` CHECK in `@orb/db` and the sessions sign-in reads hold that).
export const USER_KINDS = ["human", "agent"] as const;
export type UserKind = (typeof USER_KINDS)[number];

/** The closed set of actions an agent principal can take (D60). An action outside it cannot be spelled. */
export const AGENT_ACTIONS = ["workspace-write", "build", "test-run", "propose", "settings"] as const;
export type AgentAction = (typeof AGENT_ACTIONS)[number];
export const agentActionSchema = z.enum(AGENT_ACTIONS) satisfies z.ZodType<AgentAction>;

/** Why `canAgent` refused: each of D60's three switches, then the missing grant. */
const AGENT_REFUSALS = {
  "instance-off": "the familiar is turned off on this server",
  "owner-disabled": "the familiar's user is turned off",
  "agent-disabled": "the familiar is turned off",
  "not-granted": "the familiar holds no grant for",
} as const;
export type AgentRefusal = keyof typeof AGENT_REFUSALS;

/** The words a refusal shows its user, such as the stderr of a refused workbench command. */
export function agentRefusalLabel(refusal: AgentRefusal, action: AgentAction): string {
  return refusal === "not-granted" ? `${AGENT_REFUSALS[refusal]} ${action}` : AGENT_REFUSALS[refusal];
}

/** What `canAgent` decides over, read fresh per decision: the three switches and the grants the user approved. */
export interface AgentStanding {
  /** `users.enabled` on the agent row. */
  readonly agentEnabled: boolean;
  /** `users.enabled` on the row its `ownerUserId` names. */
  readonly ownerEnabled: boolean;
  /** `EffectiveAppConfig.buddyEnabled`. */
  readonly instanceEnabled: boolean;
  readonly grants: ReadonlySet<AgentAction>;
}

export type AgentVerdict = { readonly allowed: true } | { readonly allowed: false; readonly refusal: AgentRefusal };

/** The one agent gate (D60): every agent action is decided here. Pure; the caller reads the standing. */
export type CanAgent = (standing: AgentStanding, action: AgentAction) => AgentVerdict;

/** The brand parsers for identity strings that arrive raw: a form field, a forwarded header, a token claim, a config value. */
export const handleSchema = brandedId("Handle");
export const externalIdSchema = brandedId("ExternalId");
export const userIdSchema = brandedId("UserId");

/** Never carries passwordHash or any secret column. */
export interface AdminUserView {
  readonly id: UserId;
  readonly handle: Handle;
  readonly externalId: ExternalId | null;
  readonly role: UserRole;
  readonly enabled: boolean;
  readonly createdAt: number;
}

/** Strict output parsing refuses extra fields instead of exposing them to the browser. */
export const adminUserViewSchema = z.strictObject({
  id: brandedId("UserId"),
  handle: brandedId("Handle"),
  externalId: brandedId("ExternalId").nullable(),
  role: userRoleSchema,
  enabled: z.boolean(),
  createdAt: z.number(),
}) satisfies z.ZodType<AdminUserView>;

/** The custom CSRF request header. Cross-boundary wire fact: the client sends it every request and the
 *  server gate keys on it. `SameSite=Lax` + this header is the whole CSRF story. */
export const CSRF_HEADER = "x-orb-csrf";

/** The event URI an identity provider's back-channel logout token carries in its `events` claim (OIDC
 *  Back-Channel Logout §2.4). Cross-boundary wire fact: the provider writes it and the server's verifier requires it. */
export const OIDC_BACKCHANNEL_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";

/** The form field an identity provider posts its back-channel logout token under (OIDC Back-Channel Logout §2.5). */
export const OIDC_LOGOUT_TOKEN_FIELD = "logout_token";

/** The cleartext local-password floor. The hashing boundary, the env's initial password and the admin verbs
 *  all enforce this one value. */
export const MIN_PASSWORD_LENGTH = 8;

// The SSO mechanism selector; `foundation/env` and `infra/auth`'s `MODE_RESOLVERS` derive from this tuple.
export const AUTH_MODES = ["single-user", "local", "forward-header", "oidc"] as const;
export type AuthMode = (typeof AUTH_MODES)[number];
export const authModeSchema = z.enum(AUTH_MODES) satisfies z.ZodType<AuthMode>;

/** The bare-metal command that sets `AUTH_MODE` and `ALLOWED_HOSTS` in `.env`. The setup wizard (tooling) runs
 *  under it, and the server's refusals name it, so both read this one spelling. */
export const SETUP_COMMAND = "pnpm start --setup";

/** Where an install's settings live. Bare metal reads `.env` in the checkout; a container reads its compose env files,
 *  the operator's own being `docker/orbweaver.local.env`, and the `environment:` block of the compose file wins over
 *  both. The server's refusals and the Multi-user sign-in helper name these spellings. */
export const BARE_METAL_ENV_FILE = ".env";
export const CONTAINER_ENV_FILE = "docker/orbweaver.local.env";
export const COMPOSE_FILE = "docker-compose.yaml";
// The overlay whose own `environment:` block pins single-user and the owner fallback over both env files.
const HOST_NETWORK_OVERLAY = "docker/compose.host-network.yaml";
/** Recreates the container with changed env files; a plain restart keeps the environment it was created with. */
export const COMPOSE_UP_COMMAND = "docker compose up -d";

/** The setup answer that turns sign-in on, in the words the wizard prints. The sharing panel quotes it to a
 *  single-user owner, so both read this one spelling. */
export const SETUP_FRIENDS_ANSWER = "me and friends";

// Where the running `AUTH_MODE` came from: the `.env` file the server loads (the setup wizard writes it too), the
//  environment the process started with (a container's compose env files, a launcher, a shell export), or nowhere,
//  so the schema default applies.
const AUTH_MODE_SOURCES = ["env-file", "process-env", "default"] as const;
export type AuthModeSource = (typeof AUTH_MODE_SOURCES)[number];

// The install shape, which decides the file a setting goes in and how the server restarts.
const INSTALL_KINDS = ["container", "bare-metal"] as const;
export type InstallKind = (typeof INSTALL_KINDS)[number];

/** The sign-in modes the Multi-user helper prints a switch for, in print order. */
export const SIGN_IN_TARGET_MODES = ["local", "oidc", "forward-header"] as const satisfies readonly AuthMode[];
export type SignInTargetMode = (typeof SIGN_IN_TARGET_MODES)[number];

/** One `KEY=value` line of an env file. */
export type EnvLine = readonly [key: string, value: string];

/** The env key that selects the sign-in mode. */
export const AUTH_MODE_KEY = "AUTH_MODE";

/** The listen address key. */
export const BIND_HOST_KEY = "BIND_HOST";

/** The IPv4 loopback address. A shared just-me box pins its listener here, so friends reach it only through the share
 *  link while nothing on the LAN reaches its plain-http port. */
export const LOOPBACK_BIND_HOST = "127.0.0.1";

/** The env keys the sign-in modes read, each spelled once: the env files, the boot parse's refusals and the suites
 *  that set them name the key through these. */
export const AUTH_FALLBACK_KEY = "AUTH_FALLBACK";
export const AUTH_FALLBACK_TRUSTED_PEERS_KEY = "AUTH_FALLBACK_TRUSTED_PEERS";
export const OIDC_ISSUER_KEY = "OIDC_ISSUER";
export const OIDC_CLIENT_ID_KEY = "OIDC_CLIENT_ID";
export const OIDC_CLIENT_SECRET_KEY = "OIDC_CLIENT_SECRET";
export const OIDC_REDIRECT_URIS_KEY = "OIDC_REDIRECT_URIS";
export const FORWARD_AUTH_TRUSTED_PROXIES_KEY = "FORWARD_AUTH_TRUSTED_PROXIES";

/** The {@link AUTH_FALLBACK_KEY} value that makes an un-credentialed loopback request the owner: single-user's only
 *  credential. */
export const OWNER_FALLBACK = "owner";

/** Every {@link AUTH_FALLBACK_KEY} value: the owner fallback, or none. */
export const AUTH_FALLBACKS = [OWNER_FALLBACK, "deny"] as const;
export type AuthFallback = (typeof AUTH_FALLBACKS)[number];

/** The marker `pnpm start` sets beside the {@link AUTH_FALLBACK_KEY} it fills on a single-user child; it holds the value
 *  it filled. An `AUTH_FALLBACK=owner` the marker does not name came from the shell that ran the launcher, so it outlives
 *  a switch to password sign-in, and the restarted server refuses to boot beside it. */
export const AUTH_FALLBACK_FILL_KEY = "ORB_AUTH_FALLBACK_FILL";

/** The env keys the role policy reads to decide who owns the box and who administers it. */
export const DEFAULT_USER_HANDLE_KEY = "DEFAULT_USER_HANDLE";
export const OWNER_HANDLES_KEY = "OWNER_HANDLES";
export const OWNER_GROUP_KEY = "OWNER_GROUP";
export const OIDC_ADMIN_GROUPS_KEY = "OIDC_ADMIN_GROUPS";
export const OIDC_ALLOWED_GROUPS_KEY = "OIDC_ALLOWED_GROUPS";
export const RE_DERIVE_ROLE_ON_LOGIN_KEY = "RE_DERIVE_ROLE_ON_LOGIN";

/** The keys each sign-in mode needs beside `AUTH_MODE`, with example values the owner replaces and the boot parse
 *  accepts. */
export const SIGN_IN_MODE_KEYS = {
  local: [],
  oidc: [
    [OIDC_ISSUER_KEY, "https://auth.example.com/application/o/orbweaver/"],
    [OIDC_CLIENT_ID_KEY, "orbweaver"],
    [OIDC_CLIENT_SECRET_KEY, "your-client-secret"],
    [OIDC_REDIRECT_URIS_KEY, "https://orbweaver.example.com/api/auth/oidc/callback"],
  ],
  "forward-header": [[FORWARD_AUTH_TRUSTED_PROXIES_KEY, "172.18.0.100/32"]],
} as const satisfies Record<SignInTargetMode, readonly EnvLine[]>;

/** The sign-in keys the host-network overlay pins in its own `environment:` block (it also pins BIND_HOST and PORT,
 *  which no container fix here sets), so the only sign-in keys a container fix can find overridden there. */
export const OVERLAY_PINNED_KEYS: readonly string[] = [AUTH_MODE_KEY, AUTH_FALLBACK_TRUSTED_PEERS_KEY];

/** Why a container switch of {@link OVERLAY_PINNED_KEYS} can fail to take: any compose `environment:` block wins over
 *  the env files, an overlay's included. The server cannot see which compose files started it, so the overlay that
 *  pins the no-login set is named outright. The server's container instructions (for those keys only) and the
 *  Multi-user helper both print this sentence. */
export const ENVIRONMENT_BLOCK_WINS = `A key in any compose environment: block wins over ${CONTAINER_ENV_FILE}: ${COMPOSE_FILE}, or an overlay such as ${HOST_NETWORK_OVERLAY}, whose environment: lines set ${AUTH_MODE_KEY}: single-user and ${AUTH_FALLBACK_TRUSTED_PEERS_KEY}: empty. Remove those lines there, or start without that overlay.`;

/** The env lines that switch an install to `mode`, in print order, the same for a container and bare metal: an unset
 *  `AUTH_FALLBACK` resolves to `deny` under every login mode, and the record then trusts no fallback peer, so the
 *  container's shipped bridge peers need no line of their own. */
export function signInModeEnvLines(mode: SignInTargetMode): readonly EnvLine[] {
  return [[AUTH_MODE_KEY, mode], ...SIGN_IN_MODE_KEYS[mode]];
}

/** Env lines as env-file text, one `KEY=value` per line, the form `.env` and compose env files both read. */
export function envFileText(lines: readonly EnvLine[]): string {
  return lines.map(([key, value]) => `${key}=${value}`).join("\n");
}

// The modes that mint a session cookie, so they need the SESSION_SECRET pepper to authenticate anyone.
const COOKIE_AUTH_MODES = ["local", "oidc"] as const satisfies readonly AuthMode[];
export type CookieAuthMode = (typeof COOKIE_AUTH_MODES)[number];

export function isCookieAuthMode(mode: AuthMode): boolean {
  return (COOKIE_AUTH_MODES as readonly AuthMode[]).includes(mode);
}

const MULTI_HUMAN_CAPABLE: Record<AuthMode, (localMultiUser: boolean) => boolean> = {
  "single-user": () => false,
  local: (localMultiUser) => localMultiUser,
  "forward-header": () => true,
  oidc: () => true,
};

/** Whether this sign-in mode admits multiple humans under the current local-seating setting. */
export function isMultiHumanCapable(mode: AuthMode, localMultiUser: boolean): boolean {
  return MULTI_HUMAN_CAPABLE[mode](localMultiUser);
}

/** How a request reached the box. `https` only when a trusted hop asserts it, the IP certificate's own listener
 *  included: the app's handler never sees TLS.
 *  It picks the session cookie's name and `Secure` attribute, and the OIDC callback scheme. */
export const REQUEST_TRANSPORTS = ["https", "http"] as const;
export type RequestTransport = (typeof REQUEST_TRANSPORTS)[number];

/**
 * The session cookie's name on each request transport. The names are distinct on purpose: one jar can hold both,
 * and two cookies sharing a name would let a stale one shadow the live one in whichever order the browser sent
 * them. NEITHER FULL NAME IS A SUBSTRING OF THE OTHER, so an ad-hoc `includes` or regex against one cannot also
 * match the other.
 */
export const SESSION_COOKIE_NAMES = {
  /** `__Host-` pins Secure + host-only + path=/ (no Domain). */
  https: "__Host-orb_session",
  /** No cookie prefix: `__Host-` and `__Secure-` both REQUIRE `Secure` (RFC 6265bis §4.1.3), so a prefixed
   *  spelling without it is a `Set-Cookie` the browser discards. The word `insecure` lets an operator see in
   *  their own cookie jar that the session rides plain http. */
  http: "orb_session_insecure",
} as const satisfies Record<RequestTransport, string>;

/** Where a request's resolved client address sits: this machine (a loopback address, where nothing crosses a
 *  network), a private network, or the public internet. */
export const CLIENT_SCOPES = ["loopback", "private", "public"] as const;
export type ClientScope = (typeof CLIENT_SCOPES)[number];

// The relays a share can run: a Cloudflare quick tunnel. `SHARE_RELAY` in the server env takes a member to start one at boot.
const SHARE_RELAY_KINDS = ["quick"] as const;
export type ShareRelayKind = (typeof SHARE_RELAY_KINDS)[number];
export const shareRelayKindSchema = z.enum(SHARE_RELAY_KINDS) satisfies z.ZodType<ShareRelayKind>;

// The relay controller's states: `starting` carries the death it restarts after (null for an owner's start), `up` the
//  public URL, `down` a reason and whether a restart is still owed.
const SHARE_STATES = ["off", "starting", "up", "down"] as const;
export type ShareState = (typeof SHARE_STATES)[number];

// Why a relay is down: its process ended, it reported no URL in time, or a restart could not launch it.
const RELAY_DOWN_REASONS = ["exited", "no_url", "launch_failed"] as const;
export type RelayDownReason = (typeof RELAY_DOWN_REASONS)[number];

/** The coded refusals of `share.start` (the wire's `data.reason`), each naming a fix the Share card shows. A relayed
 *  request is never the owner, so single-user answers 401 to every visitor; a same-host relay delivers each visitor
 *  from a loopback peer, so a loopback-trusted forward-header proxy would take a visitor's forged identity header; an
 *  identity provider returns people only to its registered redirect addresses, which a relay's random name never is. */
export const SHARE_REFUSALS = ["share_single_user", "share_forward_header", "share_oidc", "share_owner_unclaimed"] as const;
export type ShareRefusal = (typeof SHARE_REFUSALS)[number];

/** The one home for which sign-in modes can share over a relay: null where a relayed visitor can sign in, else the
 *  refusal. The server's start, the Share card and the `pnpm start --share` launcher all read it. */
export const SHARE_MODE_REFUSAL = {
  "single-user": "share_single_user",
  "forward-header": "share_forward_header",
  oidc: "share_oidc",
  local: null,
} as const satisfies Record<AuthMode, ShareRefusal | null>;

/** The coded refusals and failures of the owner's Start sharing switch (`share.enableSignIn`, the wire's `cause.code`). */
export const SIGN_IN_SWITCH_CODES = {
  notSingleUser: "sign_in_not_single_user",
  container: "sign_in_container",
  unsupervised: "sign_in_unsupervised",
  ownerFallbackExported: "sign_in_owner_fallback_exported",
  passwordUnconfirmed: "sign_in_password_unconfirmed",
  envWriteFailed: "sign_in_env_write_failed",
} as const;

/** The coded refusals of the relay binary: nothing runs unless the downloaded bytes match the pinned sha256. */
export const RELAY_BINARY_REFUSALS = ["relay_platform_unsupported", "relay_binary_download_failed", "relay_binary_checksum_mismatch"] as const;
export type RelayBinaryRefusal = (typeof RELAY_BINARY_REFUSALS)[number];

// One arm per share state, keyed by its own `state` literal: a missing arm or a swapped literal fails to compile.
const relayStatusSchemas = {
  off: z.strictObject({ state: z.literal("off") }),
  starting: z.strictObject({ state: z.literal("starting"), relay: shareRelayKindSchema, restartAfter: z.enum(RELAY_DOWN_REASONS).nullable() }),
  up: z.strictObject({ state: z.literal("up"), relay: shareRelayKindSchema, url: z.url({ protocol: /^https$/u }) }),
  down: z.strictObject({ state: z.literal("down"), relay: shareRelayKindSchema, reason: z.enum(RELAY_DOWN_REASONS), restarting: z.boolean() }),
} as const satisfies { readonly [S in ShareState]: z.ZodObject<{ state: z.ZodLiteral<S> }> };

// One relay's state as the owner's Share card reads it.
const relayStatusSchema = z.discriminatedUnion("state", [relayStatusSchemas.off, relayStatusSchemas.starting, relayStatusSchemas.up, relayStatusSchemas.down]);
export type RelayStatus = z.infer<typeof relayStatusSchema>;

/** Why a share may not start, with the sentence that names its fix. */
const shareRefusalNoticeSchema = z.strictObject({ code: z.enum(SHARE_REFUSALS), message: z.string() });
export type ShareRefusalNotice = z.infer<typeof shareRefusalNoticeSchema>;

// The TCP port range a listener may take, and the longest IP literal's text (a full IPv6 address with an IPv4 tail).
const PORT_MIN = 1;
const PORT_MAX = 65_535;
const IP_LITERAL_MAX_LENGTH = 45;
const listenerPortSchema = z.int().min(PORT_MIN).max(PORT_MAX);

/** The owner's IP certificate choice (D275): this server's public address, and the two ports on this machine the
 *  router forwards to, 443 to `httpsPort` and 80 to `challengePort`. The server refuses any address that is not
 *  public before it asks a certificate authority for anything. */
export const ipCertificateSettingSchema = z.strictObject({
  address: z.string().min(1).max(IP_LITERAL_MAX_LENGTH),
  httpsPort: listenerPortSchema,
  challengePort: listenerPortSchema,
});
export type IpCertificateSetting = z.infer<typeof ipCertificateSettingSchema>;

// The IP certificate's states: off, getting its first certificate, serving https, or failed back to plain http.
const IP_CERTIFICATE_STATES = ["off", "obtaining", "active", "failed"] as const;
export type IpCertificateState = (typeof IP_CERTIFICATE_STATES)[number];

// Why a certificate is not serving: the certificate authority could not reach the challenge through port 80, any
//  other issuance error, the https port could not open, or every renewal failed until the certificate expired.
const IP_CERTIFICATE_FAILURES = ["validation_failed", "issuance_failed", "listener_failed", "expired"] as const;
export type IpCertificateFailureCode = (typeof IP_CERTIFICATE_FAILURES)[number];

/** The coded refusals of `share.enableIpCertificate`: a sign-in mode a visitor over https cannot use safely, an
 *  unclaimed owner, an address a public certificate authority can never reach, a listener bound to this machine only,
 *  and ports that collide. Nothing is asked of a certificate authority until every one holds. */
export const IP_CERTIFICATE_REFUSALS = [
  "ip_certificate_mode",
  "ip_certificate_owner_unclaimed",
  "ip_certificate_not_public",
  "ip_certificate_loopback_bind",
  "ip_certificate_ports",
] as const;
export type IpCertificateRefusal = (typeof IP_CERTIFICATE_REFUSALS)[number];

const ipCertificateFailureSchema = z.strictObject({ code: z.enum(IP_CERTIFICATE_FAILURES), message: z.string() });
export type IpCertificateFailure = z.infer<typeof ipCertificateFailureSchema>;

// One arm per certificate state, keyed by its own `state` literal. Times are epoch milliseconds.
const ipCertificateStatusSchemas = {
  off: z.strictObject({ state: z.literal("off") }),
  obtaining: z.strictObject({ state: z.literal("obtaining"), setting: ipCertificateSettingSchema }),
  active: z.strictObject({
    state: z.literal("active"),
    setting: ipCertificateSettingSchema,
    url: z.url({ protocol: /^https$/u }),
    notAfter: z.int(),
    renewAt: z.int(),
    renewalFailure: ipCertificateFailureSchema.nullable(),
  }),
  failed: z.strictObject({ state: z.literal("failed"), setting: ipCertificateSettingSchema, failure: ipCertificateFailureSchema }),
} as const satisfies { readonly [S in IpCertificateState]: z.ZodObject<{ state: z.ZodLiteral<S> }> };

// The IP certificate as the owner's Share card reads it.
const ipCertificateStatusSchema = z.discriminatedUnion("state", [
  ipCertificateStatusSchemas.off,
  ipCertificateStatusSchemas.obtaining,
  ipCertificateStatusSchemas.active,
  ipCertificateStatusSchemas.failed,
]);
export type IpCertificateStatus = z.infer<typeof ipCertificateStatusSchema>;

/** `share.status`: the relay, the live sockets of every account but the caller's, the addresses this server already
 *  answers at from the internet (under oidc the origins of `OIDC_REDIRECT_URIS`, under local the public names in
 *  `ALLOWED_HOSTS`), so the card can send friends there instead of through a relay, and the IP certificate. */
export const shareStatusSchema = z.strictObject({
  relay: relayStatusSchema,
  liveSocketCount: z.int().nonnegative(),
  publicAddresses: z.array(z.string()),
  certificate: ipCertificateStatusSchema,
});
export type ShareStatus = z.infer<typeof shareStatusSchema>;

/** `share.signInMode`: the running sign-in mode, where it came from and the install shape, all fixed at boot, and per
 *  target mode the refusal Start sharing would meet under it (null where a relayed visitor can sign in). Strict, so the
 *  only env values that reach the browser are the mode and, on an oidc box, the public origins of `OIDC_REDIRECT_URIS`
 *  its oidc refusal names; never a secret. */
export const signInModeViewSchema = z.strictObject({
  mode: authModeSchema,
  source: z.enum(AUTH_MODE_SOURCES),
  install: z.enum(INSTALL_KINDS),
  targets: z.array(z.strictObject({ mode: z.enum(SIGN_IN_TARGET_MODES), shareRefusal: shareRefusalNoticeSchema.nullable() })),
});
export type SignInModeView = z.infer<typeof signInModeViewSchema>;

/** The share fields on `/api/auth/config`. `url` is the public origin while the relay is up, served to a signed-in
 *  caller only; an anonymous visitor reads `null`, because the sign-in page needs no link to hand out. */
export const authConfigShareSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("up"), url: relayStatusSchemas.up.shape.url.nullable() }),
  z.strictObject({ state: z.enum(SHARE_STATES).exclude(["up"]), url: z.null() }),
]);
export type AuthConfigShare = z.infer<typeof authConfigShareSchema>;

/** The pre-row output: identity resolved to its stable SSO fields, BEFORE the `users` row exists. Carries
 *  no `userId` by design. `email` is a mutable contact attribute, never an identity/join key — `null`
 *  never wipes a stored email (keep-on-null). */
export interface ResolvedIdentity {
  externalId: ExternalId | null;
  /** The identity provider whose verified token carried `externalId`: the OIDC issuer or the signed forward-header
   *  issuer. `null` when no provider verified it (a proxy-asserted uid) or there is no subject. */
  externalIssuer: string | null;
  handle: Handle;
  groups: string[];
  email: string | null;
}

// SECURITY: the private member makes Principal nominal. A literal, a spread of another Principal or a
// `satisfies` check cannot produce one, so the only constructor is the cast in
// `packages/server/src/entry/auth/principal-mint.ts`, whose importers dependency-cruiser limits (D1, D40).
// The brand cannot refuse an assertion, an Object.assign intersection or an `any`-typed value. The ESLint
// `orb/principal-*` rules refuse the first two, and every rename of this name, in server and inference code.
// No rule refuses an `any` value bound or passed as a Principal (Spine-Identity-and-Auth.md §3).
// Nor does any rule refuse holding a Principal through a mutable-field type such as `{ userId: UserId }`; both mints
// freeze what they return, so a write through that alias throws, as `tests/server/entry/auth/principal-frozen.int.test.ts` shows.
// The private member is a method because Playwright's Babel transform rejects any field on a `declare class`.
declare class PrincipalMint {
  private principalMint(): void;
}

/** The post-seam, immutable, db-resolved caller, constructed ONCE and carried downstream unchanged. No
 *  `isOwner` field — owner⊇admin lives only inside the `can()` seam. `via: "fallback"` is the SAFE
 *  "this IS the owner" marker. No SSO subject (`externalId`): a reader that needs it takes it from the `users`
 *  row, so no spread or log of a Principal can carry it. */
export interface Principal extends PrincipalMint {
  readonly userId: UserId;
  readonly role: UserRoleState;
  readonly handle: Handle;
  readonly via: "cookie" | "header" | "fallback";
}

// SECURITY: the phantom key carried only by a RequestPrincipal. `orb/no-unsafe-cast` refuses every cast that names
// it, so the one source is the homed cast in `packages/server/src/entry/auth/request-principal-mint.ts`, which only
// the request seam imports (policy `mint-importers-request-principal`).
declare const requestAdmitted: unique symbol;

/** A {@link Principal} one of the request seam's paths minted: a cookie session, an SSO header or the owner fallback,
 *  each of which refuses a disabled account (Spine-Identity-and-Auth §1.8). The stored-id resolver and the frozen-host
 *  floor build plain Principals, which do not satisfy it. */
export interface RequestPrincipal extends Principal {
  readonly [requestAdmitted]: true;
}

/** The caller's own account as the funder of work it asks for on itself. Only a request Principal carries the seam's
 *  enabled read, so a Principal a resolver built from a stored id fails to compile here. */
export function ownFunderOf(principal: RequestPrincipal): AdmittedFunder {
  return castId<AdmittedFunder>(principal.userId);
}

/** `userId` as a funder when a fresh read finds its account enabled, else `null`: the proof a stored or standing id
 *  carries no request to give it. A disabled account stands as a departed one, so it funds nothing. */
export async function admitFunder(isEnabled: ResolveUserEnabled, userId: UserId): Promise<AdmittedFunder | null> {
  return (await isEnabled(userId)) ? castId<AdmittedFunder>(userId) : null;
}

/** The canonical viewer identity (`sessions.me`), projected from the request Principal at the transport seam.
 *  A stale client `globalRole` is a UI hint only; server authz always re-reads the live row. STRICT and
 *  installed as the procedure's output parser: a refactor that spreads the Principal would carry `role` and `via`,
 *  and fails the call instead of reaching the browser. */
export const viewerViewSchema = z.strictObject({
  userId: brandedId("UserId"),
  handle: brandedId("Handle"),
  globalRole: userRoleSchema,
});
export type ViewerView = z.infer<typeof viewerViewSchema>;

/** The `GET /api/auth/me` response: who the seam resolved this request as, or unauthenticated. */
export const authMeSchema = z.strictObject({
  authenticated: z.boolean(),
  handle: brandedId("Handle").nullable(),
  role: userRoleSchema.nullable(),
});
export type AuthMe = z.infer<typeof authMeSchema>;

/** The host allowlist's 421 body for an `/api/*` request: the refusal sentence and the host it refused. */
const misdirectedHostResponseSchema = z.strictObject({ error: z.string(), host: z.string() });
export type MisdirectedHostResponse = z.infer<typeof misdirectedHostResponseSchema>;
/** Optional HTTP error-body content, or the host allowlist's refusal; malformed bodies still receive the caller's status fallback. */
export const authErrorResponseSchema = z.union([z.strictObject({ error: z.string().optional() }), misdirectedHostResponseSchema]);
/** The upstream sign-out destination, or no destination for local sign-out. */
export const authLogoutResultSchema = z.strictObject({ endSessionUrl: z.string().nullable() });
export type AuthLogoutResult = z.infer<typeof authLogoutResultSchema>;

// The `can()` privilege-decision seam. Cross-boundary: admin's `can()` impl ARBITRATES, chat CALLS IN with
// a roster it loaded; the union homes at the DAG root so both sides import it down. `can()` + the
// `requireAdmin`/`requireOwner` wrappers live in `domain/guards/guard.ts`; chat reaches it by injection.

// Global-scope authority actions. `admin` = requires an administrator (owner passes too); `owner` =
//  requires the box owner.
export const GLOBAL_ACTIONS = ["admin", "owner"] as const;
export type GlobalAction = (typeof GLOBAL_ACTIONS)[number];

// Chat-resource authority actions. `read` = the present-member floor; `host` = room authority.
const CHAT_ACTIONS = ["read", "host"] as const;
export type ChatAction = (typeof CHAT_ACTIONS)[number];

// Which participant role holds room authority. A mapped record over the closed tuple, so a new role fails tsc here.
const HOLDS_ROOM_AUTHORITY = { host: true, member: false } as const satisfies Record<ParticipantRole, boolean>;

/** Whether a participant role holds room authority: the one meaning of `host` (invariant 6). */
export function isHostRole(role: ParticipantRole): boolean {
  return HOLDS_ROOM_AUTHORITY[role];
}

// The global actions each user role satisfies: the one encoding of `owner ⊇ admin`. A mapped record over the closed
// tuple, so a new role, and a new action through the tuple below, fails tsc here.
const GLOBAL_ACTIONS_OF_ROLE = {
  owner: ["owner", "admin"],
  admin: ["admin"],
  user: [],
} as const satisfies Record<UserRole, readonly GlobalAction[]>;

/** Whether a user role satisfies a global action, `owner ⊇ admin` (invariant 6). */
export function userRoleSatisfies(role: UserRole, action: GlobalAction): boolean {
  const actions: readonly GlobalAction[] = GLOBAL_ACTIONS_OF_ROLE[role];
  return actions.includes(action);
}

/** The participant roles that hold room authority, read from {@link isHostRole}: the list a SQL predicate on a role column takes. */
export const HOST_ROLES: readonly ParticipantRole[] = PARTICIPANT_ROLES.filter(isHostRole);

/** The participant roles that share `role`'s room authority, read from {@link isHostRole}: the list a fence takes to hold a
 *  seat to the standing it was admitted with. */
export function sameStandingRoles(role: ParticipantRole): readonly ParticipantRole[] {
  return PARTICIPANT_ROLES.filter((other) => isHostRole(other) === isHostRole(role));
}

/** The user roles that satisfy the `owner` action, read from {@link userRoleSatisfies}: the list a SQL predicate on a role column takes. */
export const OWNER_ROLES: readonly UserRole[] = USER_ROLES.filter((role) => userRoleSatisfies(role, "owner"));

// The global action a caller needs to grant each role: a regular account is delegated-admin work, an elevated one is
// the owner's. A mapped record over the closed tuple, so a new role must name its gate here.
const GRANT_ACTION_OF_ROLE = { owner: "owner", admin: "owner", user: "admin" } as const satisfies Record<UserRole, GlobalAction>;

/** The global action that authorizes granting a user role (invariant 6). */
export function roleGrantAction(role: UserRole): GlobalAction {
  return GRANT_ACTION_OF_ROLE[role];
}

// Each user role's standing in a list ordered by authority, owner first. A mapped record over the closed tuple, so a new
// role must name its place here.
const USER_ROLE_RANK = { owner: 0, admin: 1, user: 2 } as const satisfies Record<UserRole, number>;

/** Orders two user roles by authority, the higher first: negative when `a` outranks `b` (invariant 6). */
export function compareUserRoleRank(a: UserRole, b: UserRole): number {
  return USER_ROLE_RANK[a] - USER_ROLE_RANK[b];
}

/** Whether a re-derived user role differs from the stored one; a change, not a meaning (invariant 6). */
export function userRoleChanged(from: UserRole, to: UserRole): boolean {
  return from !== to;
}

/** The membership data chat feeds `can()` for a chat-resource decision. `can()` makes the verdict —
 *  chat never compares `role === 'host'` itself. */
export interface ChatMembership {
  readonly role: ParticipantRoleState;
}

// GLOBAL scope — the global-role axis (admin/owner).
interface GlobalResource {
  readonly kind: "global";
}
// CHAT scope — carries the {@link ChatMembership} chat loaded + fed in.
interface ChatResource {
  readonly kind: "chat";
  readonly membership: ChatMembership;
}
export type ResourceRef = GlobalResource | ChatResource;

/** The ONE privilege-decision primitive: throws `DomainForbiddenError` on deny, void on allow. The
 *  overload couples each action set to its resource kind so a mismatch is a compile error. */
export interface Can {
  (principal: Principal, action: GlobalAction, resource: GlobalResource): void;
  (principal: Principal, action: ChatAction, resource: ChatResource): void;
}

/** The exact handle to user id lookup; an unknown or disabled handle collapses to null. */
export type ResolveHandleOp = (handle: Handle) => Promise<UserId | null>;

/** The principal a user's own authority resolves to when the caller acts on their behalf. */
export type ResolveHostPrincipalOp = (userId: UserId) => Promise<Principal>;

/** The disabled-account containment read: whether a user's backing row is enabled. Read fresh per call and
 *  fail-closed: a vanished row answers `false`, never "assume enabled". Sessions owns the `users` table, so
 *  every other domain takes this as an injected op. */
export type ResolveUserEnabled = (userId: UserId) => Promise<boolean>;
