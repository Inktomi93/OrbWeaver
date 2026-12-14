import type { CredentialHealth, KeyedExecutionEvidence } from "@orb/contracts/credentials";
import type { Principal } from "@orb/contracts/identity";
import type { ProviderId } from "@orb/contracts/inference";
import type { UserCredentialId, UserId } from "@orb/kit/ids";

/** The ROW half of a connection probe. `result` is the diagnostic's verdict (the connection domain dialled);
 *  `localEndpoint` answers whether the dialled host is loopback/LAN — an offline box there is a REACHABILITY fact, never
 *  a credential problem, so it must not feed the auto-revoke strike counter (owner ruling). It is asked only for a
 *  verdict that would strike, because judging a host name can resolve it. `credential` is the key the probe sent, with the
 *  opaque evidence of its material, so a verdict lands only on that material. */
export interface RecordProbeOutcomeParams {
  readonly principal: Principal;
  readonly credential: KeyedExecutionEvidence;
  readonly result: CredentialHealth;
  readonly localEndpoint: () => Promise<boolean>;
}

/** The credentials domain's row half of a probe, injected into the connection domain that dials. */
export type RecordProbeOutcomeOp = (params: RecordProbeOutcomeParams) => Promise<CredentialHealth>;

/** Follow a connection's rename: the key labelled `from` takes `to`. A key carrying any other label keeps it. */
export interface RelabelCredentialParams {
  readonly principal: Principal;
  readonly credentialId: UserCredentialId;
  readonly from: string;
  readonly to: string;
}

/** Rename the caller's key to follow its connection's rename; answered by credentials, asked by connection. */
export type RelabelCredentialOp = (params: RelabelCredentialParams) => Promise<void>;

/** The provider this user's credential row was saved for, or `undefined` when the row is not theirs or does not exist.
 *  Answered by the credentials producer, asked by connection admission: the key is sealed to that provider, so a
 *  connection on another provider could never open it. */
export type OwnedCredentialProvider = (ownerId: UserId, credentialId: UserCredentialId) => Promise<ProviderId | undefined>;
