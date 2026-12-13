import type { GetCharacterCardOp, LoadCharacterCardTextOp } from "@orb/contracts/character";
import type { CardTextStoreInput, StoreResult } from "@orb/contracts/embeddings";
import type { ListSessionsForUserOp, RevokeAllSessionsForUserOp, RevokeSessionOp } from "@orb/contracts/session";
import type { RoleClientsWithSignal } from "@orb/inference";
import type { AdmittedFunder } from "@orb/kit/ids";
import type { AdminContext } from "./service.ts";
import type { LinkExternalIdStatement, LocalUserInsertStatement, RevokeAllForUserStatement } from "./session-statements.ts";

/** Session capabilities plus the transport-owned eviction edge; admin owns their ordering and granularity. */
export interface AdminSessionPolicyDeps {
  readonly listForUser: ListSessionsForUserOp;
  readonly revoke: RevokeSessionOp;
  readonly revokeAllForUser: RevokeAllSessionsForUserOp;
  readonly revokeAllForUserStatement: RevokeAllForUserStatement;
  readonly evictUserSockets: AdminContext["sessions"]["evictUserSockets"];
  readonly linkExternalIdStatement: LinkExternalIdStatement;
  readonly settleUnclaimedLink: AdminContext["sessions"]["settleUnclaimedLink"];
  readonly localUserInsertStatement: LocalUserInsertStatement;
  readonly isReservedHandle: AdminContext["sessions"]["isReservedHandle"];
}

/** Card producer ops stay Principal-scoped; the caller's live binding funds its own card space. */
export interface AdminCardEmbedDeps {
  readonly getCard: GetCharacterCardOp;
  readonly loadCardText: LoadCharacterCardTextOp;
  readonly store: (input: CardTextStoreInput & { readonly signal: AbortSignal }) => Promise<StoreResult>;
  readonly roleClientsFor: (funder: AdmittedFunder) => Promise<Pick<RoleClientsWithSignal, "resolved">>;
}
