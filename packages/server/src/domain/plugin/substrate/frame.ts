import { PLUGIN_FRAME_ROUTE } from "@orb/contracts/plugin";

/** The DOCUMENT path prefix the app-CSP middleware must step aside for (`entry/http/security-headers.ts`).
 *
 *  IT IS EXPORTED, NOT RE-SPELLED, AND THAT IS LOAD-BEARING. `hono/secure-headers` writes its headers AFTER the
 *  handler with `.set()`, so it OVERWRITES a handler's own policy: a routed document only carries its own CSP
 *  because the middleware skips its path. A drifted copy of this string there does not fail loudly — it silently
 *  replaces the frame's policy with the APP's, which means `script-src 'self'`, no `sandbox` directive, and an
 *  isolated frame that is no longer isolated, with nothing red. The card-frame arm derives its prefix from
 *  `CARD_FRAME_ROUTE` for exactly this reason. */
export const PLUGIN_FRAME_DOC_PREFIX = `${PLUGIN_FRAME_ROUTE}/`;

/** Byte cap for the raw mint POST. The body is a selector plus the theme block, so this is small and fixed —
 *  unlike the card mint, no document bytes ride here at all. Derived from the accepted schema (generously) so
 *  transport can never reject a valid mint. */
export const PLUGIN_FRAME_MINT_BODY_MAX_BYTES = 8192;
