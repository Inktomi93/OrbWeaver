// The persisted key family for one endpoint's facts: every snapshot about a server URL starts with its prefix, so
// a refresh that drops the prefix drops the model list, each reader's facts and the token lookups together.

import type { ModelInfoApi } from "@orb/contracts/inference";
import type { Branded, UserCredentialId, UserId } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { trimEndWhile } from "@orb/kit/strings";

// The reader segment of a mirror no native reader fills: the server's bare model list.
const BARE_LIST_READER = "list";
// Key separators: a tenant opens with the mark, and a family ends with its terminator so no key is a prefix of another.
const TENANT_MARK = "@";
const FAMILY_END = "#";

/** The router catalog's one key. It is no family: no other key starts with it and no delete is by its prefix, so it takes
 *  no terminator, and a stored snapshot (and the 0051 move that rewrote its row) stays this key's. */
export const OPENROUTER_CATALOG_KEY = "catalog:openrouter";

export const ENDPOINT_CATALOG_PREFIX = "catalog:endpoint:";
/** Every agent-sdk daemon catalog's snapshot starts with this prefix. The `#` family never reads a bare
 *  `catalog:agent-sdk` snapshot, which would hold whichever owner warmed first. */
export const AGENT_SDK_CATALOG_PREFIX = `catalog:agent-sdk${FAMILY_END}`;

/** One owner's daemon catalog under one key; the mirrors map is keyed by it, so a lookup by a bare string or by an owner
 *  alone does not compile. */
export type AgentSdkCatalogKey = Branded<"AgentSdkCatalogKey">;
const agentSdkCatalogKeySchema = brandedId("AgentSdkCatalogKey");

/** The daemon catalog one key lists, a subscription token or an API key (D372). It is the key's own even where the
 *  owner's subscription tokens share a runtime directory: two tokens can be two accounts, and a refused one must never
 *  read the other's answer. The key ends in `#`, so one key's snapshot delete drops only its own. */
export function agentSdkCatalogKey(ownerId: UserId, credentialId: UserCredentialId): AgentSdkCatalogKey {
  return agentSdkCatalogKeySchema.parse(`${AGENT_SDK_CATALOG_PREFIX}${ownerId}/${credentialId}${FAMILY_END}`);
}
const TOKENS_SEGMENT = "tokens:";
// A new segment whenever identification changes what it names, so an answer an earlier probe set wrote is never read
// again: it can name a proxy as the server it imitates.
const DETECT_SEGMENT = "detect2";

export function endpointCatalogPrefix(baseUrl: string): string {
  return `${ENDPOINT_CATALOG_PREFIX}${baseUrl}${FAMILY_END}`;
}

/** One mirror per (URL × reader × tenant): a native reader states facts the bare list lacks, so two rows on one URL
 *  through different readers never share a snapshot, and an authenticated row's list is its own credential's
 *  (`endpointMirrorTenant`; `null` is an anonymous server every row shares). A tenant sits between the URL and the
 *  reader, so no key is a prefix of another and one row's save deletes only its own snapshot. A snapshot under a
 *  URL-only key carries no native facts, so the `#` family never reads one. */
export function endpointCatalogKey(baseUrl: string, modelInfoApi: ModelInfoApi | undefined, tenant: string | null): string {
  return `${endpointCatalogPrefix(baseUrl)}${tenant === null ? "" : `${TENANT_MARK}${tenant}${FAMILY_END}`}${modelInfoApi ?? BARE_LIST_READER}`;
}

/** The per-URL detect answer sits beside the URL's reader mirrors, so a URL-wide invalidation forgets it too. */
export function endpointDetectKey(baseUrl: string): string {
  return `${endpointCatalogPrefix(baseUrl)}${DETECT_SEGMENT}`;
}

/** Every token lookup cached for one server URL; `http://h` and `http://h/` are one server. */
export function endpointTokensPrefix(baseUrl: string): string {
  return `${endpointCatalogPrefix(trimEndWhile(baseUrl, "/"))}${TOKENS_SEGMENT}`;
}

/** One model's token lookups on one server URL: a model change is a new key, so it resolves afresh. */
export function endpointTokensKey(baseUrl: string, model: string): string {
  return `${endpointTokensPrefix(baseUrl)}${model}`;
}
