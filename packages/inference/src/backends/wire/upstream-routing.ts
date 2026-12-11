// The upstream routing a route that takes a router's routing preference sends (`features.upstreamRouting`), written
// once for every runner whose route states it, so a router's chat, Responses and Messages routes route a turn the same
// way. It is the router's sticky routing: the chat id as the session key, so a conversation stays on the upstream that
// holds its cache and moves when that upstream is down. No upstream is pinned: a pin turns sticky routing off and fails
// every turn while its one upstream is down (Tier-3b-Providers.md §10). A user who wants one states the router's own
// routing block in the connection's body, which merges last and wins. A session or cache key the user names, in the
// body or the session header, replaces the chat's.

import type { UpstreamRouting } from "@orb/contracts/inference";
import type { ChatId } from "@orb/kit/ids";
import type { Resolved } from "#src/contract/resolved.ts";
import { CHAT_WIRE_KEY } from "#src/contract/wire-vocabulary.ts";
import { userOwnedBodyKeys } from "#src/plan/turns.ts";

// Each routing spelling's sticky session key, the header that names a session instead, and the body key that keys
// the cache and so the session too.
const STICKY_KEYS: Readonly<Record<UpstreamRouting, { readonly body: string; readonly header: string; readonly cacheKey: string }>> = {
  // https://openrouter.ai/docs/guides/best-practices/prompt-caching: sticky routing keys on `session_id` (or the
  // `x-session-id` header), else `prompt_cache_key`.
  "openrouter-provider": { body: "session_id", header: "x-session-id", cacheKey: CHAT_WIRE_KEY.promptCacheKey },
};

/** The body field that keeps this chat's turns on one upstream: the chat id as the router's session key. Nothing on a
 *  route that takes no routing preference, on a turn with no chat, or where the user's own body or headers name a
 *  session or a cache key. */
export function upstreamRoutingBody(
  connection: Pick<Resolved, "features" | "extras" | "transport">,
  chatId: ChatId | undefined,
): Readonly<Record<string, ChatId>> {
  const spelling = connection.features.upstreamRouting;
  if (spelling === undefined || chatId === undefined) {
    return {};
  }
  const keys = STICKY_KEYS[spelling];
  const owned = userOwnedBodyKeys(connection);
  const named = new Headers(connection.transport?.headers).has(keys.header) || owned.has(keys.body) || owned.has(keys.cacheKey);
  return named ? {} : { [keys.body]: chatId };
}
