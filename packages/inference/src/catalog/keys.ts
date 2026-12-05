// The persisted key family for one endpoint's facts: every snapshot about a server URL starts with its prefix, so
// a refresh that drops the prefix drops the model list, each reader's facts and the token lookups together.

import type { ModelInfoApi } from "@orb/contracts/inference";
import type { Branded, UserId } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { trimEndWhile } from "@orb/kit/strings";
import type { ClaudeRuntimeScope } from "../contract/runtime.ts";

export const ENDPOINT_CATALOG_PREFIX = "catalog:endpoint:";
/** Every agent-sdk daemon catalog's snapshot starts with this prefix. A snapshot under the bare `catalog:agent-sdk` key
 *  held whichever owner warmed first, so the `#` family never reads it. */
export const AGENT_SDK_CATALOG_PREFIX = "catalog:agent-sdk#";

/** One owner's daemon catalog under one sign-in scope; the mirrors map is keyed by it, so a lookup by a bare string or by
 *  an owner alone does not compile. */
export type AgentSdkCatalogKey = Branded<"AgentSdkCatalogKey">;
const agentSdkCatalogKeySchema = brandedId("AgentSdkCatalogKey");

// The segment each sign-in scope names (D372): the owner's one subscription, or one API key.
function scopeSegment(scope: ClaudeRuntimeScope): string {
  switch (scope.tool) {
    case "claude":
      return scope.tool;
    case "claude-api":
      return `${scope.tool}/${scope.credentialId}`;
    default: {
      const exhaustive: never = scope;
      throw new Error(`agentSdkCatalogKey: unknown scope ${JSON.stringify(exhaustive)}`);
    }
  }
}

/** The daemon catalog of one owner's sign-in scope: what one key, or the owner's subscription, lists. The key ends in
 *  `#`, so no scope's key is a prefix of another's and one scope's snapshot delete drops only its own. */
export function agentSdkCatalogKey(ownerId: UserId, scope: ClaudeRuntimeScope): AgentSdkCatalogKey {
  return agentSdkCatalogKeySchema.parse(`${AGENT_SDK_CATALOG_PREFIX}${ownerId}/${scopeSegment(scope)}#`);
}
const TOKENS_SEGMENT = "tokens:";
// A new segment whenever identification changes what it names, so an answer the earlier probes wrote is never read again
// (as the `#` family below): it can name a proxy as the server it imitates.
const DETECT_SEGMENT = "detect2";

export function endpointCatalogPrefix(baseUrl: string): string {
  return `${ENDPOINT_CATALOG_PREFIX}${baseUrl}#`;
}

/** One mirror per (URL × reader × tenant): a native reader states facts the bare list lacks, so two rows on one URL
 *  through different readers never share a snapshot, and an authenticated row's list is its own credential's
 *  (`endpointMirrorTenant`; `null` is an anonymous server every row shares). A tenant sits between the URL and the
 *  reader, so no key is a prefix of another and one row's save deletes only its own snapshot. The `#` family is new
 *  on purpose: a snapshot written under the old URL-only key carries no native facts and is never read again. */
export function endpointCatalogKey(baseUrl: string, modelInfoApi: ModelInfoApi | undefined, tenant: string | null): string {
  return `${endpointCatalogPrefix(baseUrl)}${tenant === null ? "" : `@${tenant}#`}${modelInfoApi ?? "list"}`;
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
