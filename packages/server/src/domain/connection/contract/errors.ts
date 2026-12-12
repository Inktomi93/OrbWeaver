// domain/connection/contract/errors — the typed connection errors. The `code` strings live in
// `@orb/contracts/inference` (`CONNECTION_OP_CODES`), because the client keys on them (no inline re-spell,
// §7.5); every reader imports them from there.

import type { EmbedWidthRefusalDetail, ProviderId, RoutableTask } from "@orb/contracts/inference";
import { CONNECTION_OP_CODES, connectionNotFoundMessage } from "@orb/contracts/inference";
import { DomainOperationError } from "@orb/kit/errors";
import type { LookupText, UserConnectionId } from "@orb/kit/ids";

/** The caller may not use this provider: no such row, or a plugin row none of the caller's enabled installs
 *  contributes (D147). One refusal for both, so another user's plugin provider has no existence oracle. */
export class ProviderUnknownError extends DomainOperationError {
  declare readonly code: typeof CONNECTION_OP_CODES.providerUnknown;
  constructor(providerId: LookupText<ProviderId>) {
    super(CONNECTION_OP_CODES.providerUnknown, `"${providerId}" is not a registered provider.`);
  }
}

/** A write that would move the caller's index onto an embedder whose vectors are not the width its connection
 *  states. The write is undone before this is thrown, so nothing was rebuilt or deleted. */
export class EmbedWidthUnmakeableError extends DomainOperationError {
  declare readonly code: typeof CONNECTION_OP_CODES.embedWidthUnmakeable;
  constructor(width: EmbedWidthRefusalDetail) {
    const expected = width.assumed ? `the ${String(width.stated)} assumed for it, since no width is set` : `the ${String(width.stated)} its connection states`;
    super(CONNECTION_OP_CODES.embedWidthUnmakeable, `The model makes ${String(width.measured)}-wide vectors, not ${expected}.`, {
      stated: width.stated,
      measured: width.measured,
      truncatable: width.truncatable,
      assumed: width.assumed,
    });
  }
}

/** A write that would move the caller's index onto an embedder whose server refused the row's key on the width probe.
 *  Undone before this is thrown, like {@link EmbedUnreachableError}. */
export class EmbedAuthError extends DomainOperationError {
  declare readonly code: typeof CONNECTION_OP_CODES.embedAuth;
  constructor() {
    super(CONNECTION_OP_CODES.embedAuth, "The embedder's server refused this connection's key, so its vector width could not be checked.");
  }
}

/** A write that would move the caller's index onto an embedder that did not answer the width probe. Undone before
 *  this is thrown, like {@link EmbedWidthUnmakeableError}: an unchecked width is never accepted. */
export class EmbedUnreachableError extends DomainOperationError {
  declare readonly code: typeof CONNECTION_OP_CODES.embedUnreachable;
  constructor() {
    super(CONNECTION_OP_CODES.embedUnreachable, "Couldn't reach this embedder to check its vector width. Try again.");
  }
}

/** A role's capability read found no connection to read: nothing is bound for the role, or the bound row is gone. A
 *  coded refusal, so a client names the missing model instead of printing the runtime's sentence. */
export class RoleModelUnsetError extends DomainOperationError {
  declare readonly code: typeof CONNECTION_OP_CODES.roleModelUnset;
  constructor(task: RoutableTask, options: { readonly cause: unknown }) {
    super(CONNECTION_OP_CODES.roleModelUnset, `No model is set for the ${task} role.`);
    this.cause = options.cause;
  }
}

export class ConnectionNotFoundError extends DomainOperationError {
  declare readonly code: typeof CONNECTION_OP_CODES.notFound;
  constructor(connectionId: UserConnectionId) {
    super(CONNECTION_OP_CODES.notFound, connectionNotFoundMessage(connectionId, String.raw));
  }
}
