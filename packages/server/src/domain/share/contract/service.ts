// domain/share — the typed surface. The owner starts, stops and reads one relay (a quick tunnel) that makes this box
// reachable from the internet; the relay controller owns the process and the relay host it admits.

import type { RequireAdmin, RequireOwner, ServerRestartPort } from "@orb/contracts/admin";
import type {
  AuthMode,
  AuthModeSource,
  InstallKind,
  IpCertificateRefusal,
  IpCertificateSetting,
  IpCertificateStatus,
  Principal,
  RelayStatus,
  ShareRefusalNotice,
  ShareRelayKind,
  ShareStatus,
  SignInModeView,
} from "@orb/contracts/identity";
import type { OwnerNeedsPassword } from "@orb/contracts/session";
import type { CertificateSettingOp, SaveCertificateSettingOp } from "@orb/contracts/settings";
import type { Clock, TimerScheduler } from "@orb/kit/time";
import type { AuditEntry, Logger, SocketInspector } from "#foundation/observability";
import type { AcmeIssuer, CertificateStore } from "#infra/acme";
import type { RelayHostWriter } from "#infra/auth";
import type { TlsTerminator, TlsTerminatorOptions } from "#infra/network";
import type { RelayLauncher } from "#infra/relay";
import type { EditEnvFile } from "#infra/storage";
import type { EnableIpCertificateParams, EnableSignInParams, ShareParams } from "./params.ts";

/** The one relay this process runs. It admits the relay's host the moment the relay reports its URL and drops it when
 *  the relay stops or dies; a death restarts it on a bounded schedule. Nothing here is persisted: a restart ends it. */
export interface RelayController {
  /** Starts a relay unless one is starting or up, and resolves once it is spawned; the URL arrives later as `up`.
   *  @throws a `DomainOperationError` with a `RELAY_BINARY_REFUSALS` code when the binary is refused; nothing ran. */
  readonly start: () => Promise<RelayStatus>;
  /** Ends the relay, cancels any restart and drops its host. Never throws. */
  readonly stop: () => void;
  readonly status: () => RelayStatus;
}

/** The controller's seams, wired at the composition root (`entry/lifecycle.ts`). */
export interface RelayControllerDeps {
  readonly logger: Logger;
  readonly relay: ShareRelayKind;
  readonly launcher: RelayLauncher;
  /** The relay host registry's write side (`infra/auth`); this controller is its only writer. */
  readonly hosts: RelayHostWriter;
  /** The loopback URL of this server's own listener, which the relay forwards to. */
  readonly origin: () => string;
  readonly now: Clock;
  /** Runs `run` once after `ms`; the returned function cancels it. */
  readonly schedule: TimerScheduler["timeoutUnref"];
}

/** The IP certificate lifecycle (D275): obtain, serve over https, renew on a schedule, and fall back to plain http.
 *  Nothing here reads or writes the owner's setting; the verbs persist it and hand it over. */
export interface CertificateController {
  /** Serves `setting`: a stored certificate for its address while one is still usable, else a new order in the
   *  background. Resolves at once with `active` or `obtaining`; an unchanged setting already serving is left alone. */
  readonly enable: (setting: IpCertificateSetting) => Promise<IpCertificateStatus>;
  /** Stops serving, cancels every timer and deletes the certificate files; the account key stays. */
  readonly disable: () => Promise<void>;
  readonly status: () => IpCertificateStatus;
}

export interface OwnedCertificateController extends CertificateController, AsyncDisposable {
  readonly settle: () => Promise<void>;
}

export interface CertificateTransitions extends AsyncDisposable {
  readonly run: <T>(job: () => Promise<T>) => Promise<T>;
}

/** The controller's seams, wired at the composition root (`entry/lifecycle.ts`). */
export interface CertificateControllerDeps {
  readonly logger: Logger;
  readonly issuer: AcmeIssuer;
  readonly store: CertificateStore;
  /** Opens the https listener on the app listener's interface, forwarding to the app over loopback. */
  readonly startHttps: (options: Pick<TlsTerminatorOptions, "port" | "certificatePem" | "keyPem">) => Promise<TlsTerminator>;
  /** The app listener's interface, which the HTTP-01 responder shares; undefined is every interface. */
  readonly bindHost: string | undefined;
  readonly now: Clock;
  /** Runs `run` once after `ms`; the returned function cancels it. */
  readonly schedule: TimerScheduler["timeoutUnref"];
}

/** Why the IP certificate may not start, with the sentence that names its fix. */
export interface IpCertificateRefusalNotice {
  readonly code: IpCertificateRefusal;
  readonly message: string;
}

/** The facts the IP certificate's preconditions read beside {@link ShareFacts}. */
export interface CertificateFacts {
  /** True when the app listener admits connections from beyond loopback (`BindPosture.publicBind`). */
  readonly publicBind: boolean;
  /** The port the app listener serves plain http on. */
  readonly appPort: () => number;
}

/** The IP certificate's preconditions over one setting: the refusal, else the setting with its address canonical. */
export type CertificateCheckResult = { readonly refusal: IpCertificateRefusalNotice } | { readonly refusal: null; readonly setting: IpCertificateSetting };

/** What the boot-time certificate start did, for the lifecycle's log line. */
export type CertificateBootOutcome =
  | { readonly kind: "not_configured" }
  | { readonly kind: "refused"; readonly refusal: IpCertificateRefusalNotice }
  | { readonly kind: "started"; readonly certificate: IpCertificateStatus };

/** The facts a share's preconditions read. */
export interface ShareFacts {
  readonly authMode: AuthMode;
  /** Read only under `local`, the one mode with a first-run owner claim. */
  readonly ownerNeedsPassword: OwnerNeedsPassword;
  /** Where the owner finishes setup: this machine's own origin. */
  readonly localSetupUrl: () => string;
  /** The addresses a stranger already reaches this server at (`publicAddresses` in `foundation/env`). */
  readonly publicAddresses: readonly string[];
}

/** Puts the seating settings back as {@link ShareServiceDeps.enableSeating} found them. */
type RestoreSeating = () => Promise<void>;

/** What a boot-time or post-claim start did, for the lifecycle's log line. */
export type ShareBootOutcome =
  | { readonly kind: "started"; readonly relay: RelayStatus }
  | { readonly kind: "refused"; readonly refusal: ShareRefusalNotice }
  | { readonly kind: "failed"; readonly code: string; readonly message: string }
  | { readonly kind: "not_waiting" };

/** What the composition root hands the share service. */
export interface ShareServiceDeps extends ShareFacts, CertificateFacts {
  readonly logger: Logger;
  readonly relay: RelayController;
  readonly certificate: CertificateController;
  /** The owner's stored IP certificate choice, or null when it is off. */
  readonly certificateSetting: CertificateSettingOp;
  /** Persists the choice as `principal`, the owner; null turns it off. */
  readonly saveCertificateSetting: SaveCertificateSettingOp;
  /** Turns on, as the owner, whichever of the two settings a public link needs is off: multi-human seating, so
   *  friends can be invited into rooms, and discreet login, so the sign-in page a stranger reaches names no
   *  account. Every start runs it once the preconditions hold, before the relay spawns. It resolves with the step
   *  that puts back exactly what it changed, which a start runs when the relay fails to start. */
  readonly enableSeating: () => Promise<RestoreSeating>;
  readonly requireOwner: RequireOwner;
  /** Admits the owner and a delegated admin: the sign-in mode read is shown to both. */
  readonly requireAdmin: RequireAdmin;
  /** Where the running sign-in mode came from (`authModeSource` in `foundation/env`). */
  readonly authModeSource: AuthModeSource;
  /** Whether the shell that started this process set `AUTH_FALLBACK=owner` (`ownerFallbackExported` in `foundation/env`):
   *  it would outlive the sign-in switch's restart, which refuses to boot beside it. */
  readonly ownerFallbackExported: boolean;
  readonly install: InstallKind;
  /** The live stream sockets on the box, or one user's alone when `userId` is given. */
  readonly liveSocketCount: SocketInspector["liveSocketCount"];
  readonly audit: (entry: AuditEntry, at: number) => Promise<void>;
  readonly now: Clock;
  /** The supervised process restart the sign-in switch ends with (`entry/lifecycle.ts`). */
  readonly serverRestart: ServerRestartPort;
  /** Stores `password` as the owner's own credential (`admin.resetPassword`: audited, the owner's sessions revoked). */
  readonly setOwnerPassword: (principal: Principal, password: string) => Promise<void>;
  /** True when `password` signs the owner in through the local login's own check (`sessions.authenticate`). */
  readonly ownerPasswordSignsIn: (principal: Principal, password: string) => Promise<boolean>;
  /** The rewrite of the `.env` file this process loaded (`infra/storage`). */
  readonly editEnvFile: EditEnvFile;
}

/** The DI bundle the verbs close over: the deps plus the one precondition check every start runs. */
export interface ShareContext extends ShareServiceDeps {
  readonly certificateTransition: CertificateTransitions["run"];
  readonly refusal: () => Promise<ShareRefusalNotice | null>;
  /** The IP certificate's preconditions, run by the owner's enable and by the boot start alike. */
  readonly certificateRefusal: (setting: IpCertificateSetting) => Promise<CertificateCheckResult>;
  /** What every verb answers: the relay, the live sockets of every account but the caller's (the owner's own tabs
   *  never read as a visitor) and the public addresses. */
  readonly statusFor: (principal: Principal, relay: RelayStatus) => ShareStatus;
}

/** The share surface. `start`, `stop` and `status` are owner-only at the verb; the two boot ops have no caller, because
 *  the launcher's `SHARE_RELAY` asked for the relay before any request, and they run the same preconditions. */
export interface ShareService {
  readonly start: (params: ShareParams) => Promise<ShareStatus>;
  readonly stop: (params: ShareParams) => Promise<ShareStatus>;
  readonly status: (params: ShareParams) => Promise<ShareStatus>;
  /** The `SHARE_RELAY` boot start. A refusal for an unclaimed owner is remembered for {@link ShareService.resumeAfterOwnerClaim}. */
  readonly startAtBoot: () => Promise<ShareBootOutcome>;
  /** Called after the first-run claim sets the owner password: starts the relay the boot start was waiting to start. */
  readonly resumeAfterOwnerClaim: () => Promise<ShareBootOutcome>;
  /** Owner-only: stores the IP certificate choice and starts getting the certificate. */
  readonly enableIpCertificate: (params: EnableIpCertificateParams) => Promise<ShareStatus>;
  /** Owner-only: turns the IP certificate off and deletes it; plain http keeps serving. */
  readonly disableIpCertificate: (params: ShareParams) => Promise<ShareStatus>;
  /** The boot start of a stored IP certificate choice, after the listener binds; the same preconditions run first. */
  readonly resumeIpCertificate: () => Promise<CertificateBootOutcome>;
  /** Owner or admin: the running sign-in mode, its source, the install shape, and the share refusal per target mode. */
  readonly signInMode: (params: ShareParams) => Promise<SignInModeView>;
  /** Owner-only, on a single-user bare-metal install under the supervisor: stores the owner password, turns on the
   *  seating a share needs, writes the local sign-in mode into `.env` and restarts. Resolves once the restart is asked for.
   *  @throws a `DomainOperationError` with a {@link SIGN_IN_SWITCH_CODES} code, the weak-password code, or a
   *  `DomainConflictError` while a switch is under way; the install then stays single-user. */
  readonly enableSignIn: (params: EnableSignInParams) => Promise<void>;
}

/** The coded refusals and failures of {@link ShareService.enableSignIn}. */
export const SIGN_IN_SWITCH_CODES = {
  notSingleUser: "sign_in_not_single_user",
  container: "sign_in_container",
  unsupervised: "sign_in_unsupervised",
  ownerFallbackExported: "sign_in_owner_fallback_exported",
  passwordUnconfirmed: "sign_in_password_unconfirmed",
  envWriteFailed: "sign_in_env_write_failed",
} as const;

export interface OwnedShareService extends ShareService, AsyncDisposable {}
