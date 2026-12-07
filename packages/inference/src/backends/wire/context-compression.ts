// The router's context-compression plugin, written once for every runner whose route sends it
// (`features.contextCompression`), so a router's chat, Responses and Messages routes carry the preset's ask the same way.
// Every OpenRouter inference route takes `plugins` (docs/law/openrouter-api-surface.md, Plugins). The plugin goes out on
// every turn of such a route: off as `enabled: false`, which turns an account default off.

import type { ResolvedChatKnobs } from "#src/contract/resolve.ts";
import type { Resolved } from "#src/contract/resolved.ts";

const PLUGINS_KEY = "plugins";
const CONTEXT_COMPRESSION_PLUGIN = "context-compression";
const MIDDLE_OUT_ENGINE = "middle-out";

/** The `plugins` body field that asks for, or turns off, the router's context compression. Nothing on a route that
 *  sends no such plugin. */
export function contextCompressionBody(
  connection: Pick<Resolved, "features">,
  knobs: Pick<ResolvedChatKnobs, "contextCompression">,
): Readonly<Record<string, readonly Readonly<Record<string, string | boolean>>[]>> {
  if (!connection.features.contextCompression) {
    return {};
  }
  const plugin =
    knobs.contextCompression === true
      ? { id: CONTEXT_COMPRESSION_PLUGIN, enabled: true, engine: MIDDLE_OUT_ENGINE }
      : { id: CONTEXT_COMPRESSION_PLUGIN, enabled: false };
  return { [PLUGINS_KEY]: [plugin] };
}
