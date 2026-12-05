// The write-seam refusals a connection row AND a draft of one both pass before anything is stored or dialed
// (an admin provider row's fixed base URL passes the same egress admission):
// the provider is one the caller may use, an endpoint row names an admitted http(s) server (a hosted one
// names none), and a named credential is the caller's and saved for the row's provider. One home, so
// `create`/`update` and the draft catalog reads cannot disagree about what a legal draft is — a draft that lists
// models is a draft that saves.

import type { ProviderDef, ProviderId } from "@orb/contracts/inference";
import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
import { DomainOperationError } from "@orb/kit/errors";
import { effectiveHttpPort } from "@orb/kit/http-endpoint";
import type { LookupText, UserCredentialId, UserId } from "@orb/kit/ids";
import { parseIp } from "@orb/kit/ip";
import { ProviderUnknownError } from "../contract/errors.ts";
import type { ConnectionContext } from "../contract/service.ts";

const LOCALHOST = "localhost";

/** The registry row `ownerId` may use (D147: a plugin row only for the owner of an enabled install that
 *  contributes it). A plugin provider's `baseUrl` is its author's host, so this refusal is what keeps one
 *  user's typed key from being dialed at another user's plugin. */
export function requireProvider(ctx: ConnectionContext, ownerId: UserId, providerId: LookupText<ProviderId>): ProviderDef {
  const provider = ctx.runtime.providers.registry.get(providerId, ownerId);
  if (provider === undefined) {
    throw new ProviderUnknownError(providerId);
  }
  return provider;
}

/** The base-URL rule: an `auth: endpoint` row NEEDS one (parsed, admitted); every other provider fixes its
 *  own and the row must not carry one. A refusal names the exact authority the owner's Admit writes down. */
export async function requireBaseUrl(ctx: ConnectionContext, provider: ProviderDef, baseUrl: string | null): Promise<void> {
  if (requireBaseUrlShape(provider, baseUrl)) {
    await requireAdmittedUrl(ctx, baseUrl);
  }
}

/** The base-URL rule's shape half, which reads no network: whether the row must name a URL of its own. */
export function requireBaseUrlShape(provider: ProviderDef, baseUrl: string | null): baseUrl is string {
  if (provider.auth !== "endpoint") {
    if (baseUrl !== null) {
      throw new DomainOperationError(CONNECTION_OP_CODES.baseUrlShape, `${provider.label} has a fixed endpoint; a connection may not name one.`);
    }
    return false;
  }
  if (baseUrl === null) {
    throw new DomainOperationError(CONNECTION_OP_CODES.baseUrlShape, `${provider.label} is your own server — a base URL is required.`);
  }
  return true;
}

/** The F12 egress admission of a URL the server will dial, refused with the exact authority the owner's Admit
 *  writes down. A connection's base URL and an admin provider row's fixed base URL both pass it. */
export async function requireAdmittedUrl(ctx: ConnectionContext, baseUrl: string): Promise<void> {
  const admission = await ctx.endpointAdmission(baseUrl);
  if (admission === "invalid") {
    throw new DomainOperationError(CONNECTION_OP_CODES.baseUrlInvalid, `"${baseUrl}" is not an http(s) URL.`);
  }
  if (admission === "refused") {
    const url = new URL(baseUrl);
    const authority = `${url.hostname}:${String(effectiveHttpPort(url.protocol, url.port))}`;
    // A bracketed IPv6 literal parses too once unbracketed; a name is the case the resolver refused.
    const named = parseIp(url.hostname.replace(/^\[|\]$/gu, "")) === null && url.hostname !== LOCALHOST;
    throw new DomainOperationError(
      CONNECTION_OP_CODES.baseUrlRefused,
      `"${authority}" ${named ? "resolves to" : "is"} a private address this deployment does not admit.`,
    );
  }
}

/** Not-yours and does-not-exist are ONE refusal (`ownedCredentialProvider` answers undefined for both), so the code is
 *  no existence oracle for a credential id a caller can type. A key saved for another provider is refused here rather
 *  than at the first send: it is sealed to its own provider, so the send could only fail to open it. */
export async function requireCredential(ctx: ConnectionContext, ownerId: UserId, credentialId: UserCredentialId | null, provider: ProviderDef): Promise<void> {
  if (credentialId === null) {
    return;
  }
  const savedFor = await ctx.ownedCredentialProvider(ownerId, credentialId);
  if (savedFor === undefined) {
    throw new DomainOperationError(CONNECTION_OP_CODES.credentialForeign, `credential ${credentialId} is not yours.`);
  }
  if (savedFor !== provider.id) {
    throw new DomainOperationError(
      CONNECTION_OP_CODES.credentialProviderMismatch,
      `credential ${credentialId} is a key for ${savedFor}, not for ${provider.label}.`,
    );
  }
}
