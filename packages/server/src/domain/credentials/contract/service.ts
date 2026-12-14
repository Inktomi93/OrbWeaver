// The typed API surface: CredentialContext (the DI bundle, which the entry root passes straight to
// createCredentialsService) and CredentialsService (the verb interface). Every cross-feature/infra dep arrives as
// an injected op — credentials sideways-imports no sibling runtime.
//
// UNDER CONNECTIONS-AS-THE-UNIT (inference program §5.3, ground5 M9): a credential row is a SEALED SECRET WITH A
// LABEL, and connections give it meaning. WHICH key resolves is the connection's `credentialId` — there is no
// `active` flag, no `setActive`, no per-provider slot resolution. The endpoint diagnostics
// (`testHealth`'s dial, `inspectEndpoint`, `fetchModels`) are CONNECTION verbs (the URL is on the connection
// row); what stays here is the ROW side of a probe outcome — `recordProbeOutcome` writes the revocation / strike
// consequences, because only this domain writes `user_credentials`.

import type { CredentialStorageStatus, CredentialView, ResolvedSecret } from "@orb/contracts/credentials";
import type { ProviderId } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import type { ClaudeRuntimeScope, InferenceDeps, InferenceRuntime, ProviderRegistry } from "@orb/inference";
import type { UserCredentialId, UserId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AuditEntry, Logger } from "#foundation/observability";
import type { SecretBox } from "#infra/crypto";
import type { UserRuntimeDirs } from "#infra/storage";
import type { EmitUserEvent } from "#src/ports/character.needs.ts";
import type { RecordProbeOutcomeOp, RelabelCredentialOp } from "#src/ports/credentials.ts";
import type { CredentialHealthThrottle } from "./health.ts";
import type {
  AddCredentialParams,
  ClearRevokedParams,
  ListCredentialsParams,
  MarkRevokedByUserParams,
  RemoveCredentialParams,
  ReplaceCredentialParams,
  ResolveCredentialParams,
} from "./params.ts";

/** The DI bundle the credential verbs close over, wired at the composition root. */
export interface CredentialContext {
  readonly logger: Logger;
  readonly healthThrottle: Omit<CredentialHealthThrottle, keyof Disposable>;
  readonly db: Db;
  readonly now: Clock;
  readonly newCredentialId: () => UserCredentialId;
  readonly box: SecretBox;
  /** The provider row `viewer` may use (built-in ∪ runtime rows; a plugin row only for the owner of an enabled
   *  install contributing it, D147), or undefined. `add` uses the row's branded id directly: the id is half the
   *  AAD, so membership validation and branding must be one operation. */
  readonly findProvider: ProviderRegistry["get"];
  /** The db-bound best-effort `logAudit`, wired at the composition root. Every credential mutation
   *  writes a durable `audit_logs` row IN ADDITION TO the ephemeral `securityEvent`/`emitUserEvent` — a leaked
   *  or rotated key must leave a persistent forensic trail, not just a pino line that ages out. Best-effort:
   *  the audit channel never breaks the primary mutation (see `foundation/observability/audit.ts`). */
  readonly audit: (entry: AuditEntry, at: number) => Promise<void>;
  /** Fires `credentialsChanged` with the owner's `userId` after every user-facing credential mutation's
   *  durable write, so a second device's list refetches. */
  readonly emitUserEvent: EmitUserEvent;
  /** The runtime directory scope a key's children run in, read from the sign-in of the row the key was saved for,
   *  including a plugin provider whose install is disabled (read from the owner's claim, which
   *  {@link CredentialContext.findProvider} does not serve); undefined when its children keep no directory. */
  readonly runtimeScopeOf: (providerId: ProviderId, ownerId: UserId, credentialId: UserCredentialId) => Promise<ClaudeRuntimeScope | undefined>;
  /** Remove one runtime directory scope of the owner's (D372). */
  readonly releaseRuntimeScope: UserRuntimeDirs["remove"];
  /** Forget the daemon catalog one of the owner's keys listed, held and stored (D372). */
  readonly releaseAgentSdkCatalog: InferenceRuntime["catalogs"]["releaseAgentSdkCatalog"];
  /** Forget the endpoint model lists one of the owner's keys listed, held and stored, for every connection that signs
   *  in with it, so the next listing asks the key's current secret. */
  readonly releaseEndpointCatalogs: (ownerId: UserId, credentialId: UserCredentialId) => Promise<void>;
}

/** The credential surface. The turn-time `resolve` is the only consumer-facing construction of a
 *  `ResolvedSecret`; CRUD is ownership-scoped; health has the runner-internal (`maybeRevokeOnAuthFailed`) vs
 *  user-facing (`markRevokedByUser`) split — must not merge. */
export interface CredentialsService {
  // Turn-time
  readonly resolve: (params: ResolveCredentialParams) => Promise<ResolvedSecret>;
  readonly maybeRevokeOnAuthFailed: NonNullable<InferenceDeps["onAuthFailed"]>;
  /** The ROW half of a connection probe (the connection domain dials; this domain records): applies the
   *  revoke / strike / clear consequences of a `CredentialHealth` verdict and re-stamps `checkedAt`. */
  readonly recordProbeOutcome: RecordProbeOutcomeOp;

  // CRUD
  /** Store a NEW key; never overwrites an existing one. */
  readonly add: (params: AddCredentialParams) => Promise<CredentialView>;
  /** Replace one stored key's secret in place, named by id — the only way a stored secret changes. */
  readonly replace: (params: ReplaceCredentialParams) => Promise<CredentialView>;
  /** Rename a key to follow its connection's rename, only while it still carries the connection's old name. */
  readonly relabel: RelabelCredentialOp;
  readonly remove: (params: RemoveCredentialParams) => Promise<void>;
  readonly list: (params: ListCredentialsParams) => Promise<CredentialView[]>;
  /** Is per-user credential STORAGE configured on this deployment (CREDENTIAL-STORAGE-SILENT-FAIL)? The READ
   *  half of the `credentials_disabled` refusal every write verb already carries — asked BEFORE a secret is
   *  typed, so the UI can refuse the input instead of collecting a key it cannot keep. Param-free: the answer
   *  is a property of the deployment, identical for every caller, and names no row. */
  readonly storageStatus: () => Promise<CredentialStorageStatus>;

  // Health
  /** User-facing revoke (adds the ownership check). MUST stay distinct from `maybeRevokeOnAuthFailed`. */
  readonly markRevokedByUser: (params: MarkRevokedByUserParams) => Promise<void>;
  readonly clearRevoked: (params: ClearRevokedParams) => Promise<void>;
  readonly probeKeyDecrypt: () => Promise<boolean>;
}
