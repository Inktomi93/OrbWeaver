// @orb/contracts/plugin/frame — the wire for the PLUGIN-FRAME DOORWAY and the frame's postMessage BRIDGE.
// Two separate boundaries live here because both are crossed by the same
// untrusted document and neither may be spelled twice:
//
//   1. THE DOORWAY (client ↔ server, HTTP). `POST /api/plugin-frame` mints a per-user handle for one registered
//      `frame`-tier surface; `GET /api/plugin-frame/<id>` serves that document with ITS OWN response CSP. It is
//      the card-frame doorway's shape (`@orb/contracts/chat/card-frame`) — and it is deliberately NARROWER on
//      the one axis that matters: THE MINT CARRIES NO DOCUMENT BYTES. A card mint posts the card's markup (bytes
//      the viewer's own browser already holds); a plugin-frame mint posts a (pluginId, surfaceId) SELECTOR and
//      the server assembles the document from bytes IT holds, off the caller's own resident plugin instance. So
//      no client — not even the authenticated one — can mint an arbitrary document at this origin.
//
//      What the mint DOES carry is the theme: concrete `--*` colour values and a font-family list, because a
//      null-origin realm cannot resolve the app's `var(--token)` cascade (`use-sandbox-theme.ts`). Those are
//      re-clamped server-side by `clampCardFrameThemeTokens`/`clampCardFrameFontFamily` (`isSafeColor` and the
//      font-list grammar), so the only client-supplied content in the document is values that passed OUR
//      predicate — the same posture, and the same clamps, the card-frame mint uses.
//
//   2. THE BRIDGE (frame → embedder, postMessage). The frame has NO NETWORK OF ITS OWN: the served document's
//      policy is `default-src 'none'` with no `connect-src`, so fetch/XHR/WebSocket/EventSource/sendBeacon are
//      all refused. Its ONE channel to anything is `parent.postMessage`, and the embedder relays a validated
//      call to the SAME re-gated `plugin.uiHostCall` proc the scripted tier uses.
//
//      THE MESSAGE IS UNTRUSTED INPUT FROM A HOSTILE DOCUMENT, twice over. Authentication is WINDOW IDENTITY and
//      can be nothing else: every sandboxed document reports `event.origin === "null"`, so an origin check would
//      accept any opaque frame on the page — a sibling card frame, another plugin's frame, an ad iframe. The
//      embedder checks `event.source === iframe.contentWindow`; THIS file owns the other half, the payload, and
//      it parses rather than trusts. Neither half is sufficient alone, which is why they are separated.

// Strip mode: these schemas also read plugin guest data, which can carry keys this release does not declare.
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { cardFrameStyleTokensSchema, frameDocumentUrlSchema } from "../chat/card-frame.ts";
import { PLUGIN_SURFACE_ID_RE } from "./surface-declaration.ts";

/** The route prefix — the mint POSTs here, the frame document is `${PLUGIN_FRAME_ROUTE}/<id>`. */
export const PLUGIN_FRAME_ROUTE = "/api/plugin-frame";

/** Build the frame URL for a minted handle. One home so the client never re-spells the path. */
export function pluginFrameUrl(id: string): string {
  return `${PLUGIN_FRAME_ROUTE}/${id}`;
}

/** Build the bounded asset URL behind one active frame handle. The caller names only the installed bundle
 * path; the route derives the owner and plugin from the handle and resolves the CAS id server-side. */
export function pluginFrameAssetUrl(id: string, bundlePath: string): string {
  return `${pluginFrameUrl(id)}/asset?path=${encodeURIComponent(bundlePath)}`;
}

// Theme bounds — the card-frame mint's, reused rather than re-guessed (the values are re-clamped server-side
// regardless; these only bound the PARSE).
const MAX_THEME_TOKENS = 24;
const MAX_TOKEN_NAME_CHARS = 64;
const MAX_TOKEN_VALUE_CHARS = 64;
const MAX_FONT_FAMILY_CHARS = 120;

/** The surface id's grammar — the `host.ui.registerFrame` id (`PLUGIN_SURFACE_ID_RE`), the same bounded
 *  plugin-local ident the router validates a `surfaceId` with. A named const (not an inline `z.string()`) both
 *  because it is a real grammar and because the `orb/no-raw-id` rule reads an inline `z.string()` under an `*Id`
 *  key as a dropped FK brand — which this is not (a surface id is plugin-local, never an entity). */
const surfaceIdSchema = z.string().regex(PLUGIN_SURFACE_ID_RE);

/** The mint request. `strictObject` — an unknown key is a REJECT, not a silent strip: this body selects which
 *  surface a security boundary is built for, so a typo must fail loudly rather than resolve to something else.
 *  Note what is ABSENT and cannot be added by a caller: any policy field, any posture field, any document bytes. */
export const pluginFrameMintRequestSchema = z.strictObject({
  /** WHICH plugin — BRANDED (`typeIdSchema`), the router's own `pluginId` shape: a malformed id is a 400 at the
   *  schema, and a well-formed FOREIGN id resolves absent through the owner-scoped `getFrameBody` read (leak-free
   *  404). The brand also carries `PluginId` into the doorway so no `as PluginId` cast is needed there. */
  pluginId: typeIdSchema(ID_PREFIX.plugin),
  /** WHICH of that plugin's surfaces — the `host.ui.registerFrame` id grammar. */
  surfaceId: surfaceIdSchema,
  /** Concrete theme-resolved `--*` colors for the document's base body rule. Re-clamped server-side by
   *  `clampCardFrameThemeTokens` (`isSafeColor`) — these caps only bound the PARSE. */
  themeTokens: z
    .record(z.string().max(MAX_TOKEN_NAME_CHARS), z.string().max(MAX_TOKEN_VALUE_CHARS))
    .refine((r) => Object.keys(r).length <= MAX_THEME_TOKENS, { error: `at most ${MAX_THEME_TOKENS} tokens` })
    .optional(),
  /** The card frame's closed NON-COLOR slice, parsed by the card mint's own schema: a key outside it or a value
   *  outside its grammar is a 400, never a silent strip. A second field rather than more keys in `themeTokens`
   *  because `isSafeColor` is color-only. The server still re-clamps, which bounds the root size. */
  styleTokens: cardFrameStyleTokensSchema.optional(),
  /** The resolved UI font-family list. Re-validated server-side against the kit font-list grammar. */
  fontFamily: z.string().max(MAX_FONT_FAMILY_CHARS).optional(),
});
/** Type twin of {@link pluginFrameMintRequestSchema}. */
export type PluginFrameMintRequest = z.infer<typeof pluginFrameMintRequestSchema>;

/** The mint response — the frame URL plus the handle's lifetime, so a long-lived tab can re-mint before a
 *  remount finds an expired handle rather than discovering it as a blank frame. */
export const pluginFrameMintResponseSchema = z.strictObject({
  url: frameDocumentUrlSchema(PLUGIN_FRAME_ROUTE),
  expiresInMs: z.int().positive(),
});

// ── The postMessage BRIDGE ────────────────────────────────────────────────────────────────────────────────────

/** One host call, as it arrives from the frame. `args` is `unknown` on purpose: this boundary bounds SHAPE and
 *  SIZE, and the server re-validates the arguments per function with the membrane's own schemas — a second,
 *  weaker arg validation here would be a place for the two to disagree. */
export interface PluginFrameCall {
  readonly callId: string;
  readonly fn: string;
  readonly args: unknown;
}

/** The embedder's reply to one call. `ok: false` carries a SHORT, plugin-facing reason — never a server error
 *  body: the frame is untrusted, and a refusal that echoed internals back into it would be a leak through the
 *  one channel we deliberately keep open. */
export type PluginFrameResult =
  | { readonly callId: string; readonly ok: true; readonly value: unknown }
  | { readonly callId: string; readonly ok: false; readonly error: string };
