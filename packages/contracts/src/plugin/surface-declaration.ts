// @orb/contracts/plugin/surface-declaration — the surface REGISTRATION vocabulary the manifest and the surface
// schema share: where a surface may mount, its id grammar and its title cap, plus the manifest's optional
// declaration of the surfaces a bundle registers.
//
// IT IS A LEAF, AND THAT IS THE POINT. `./manifest.ts` needs the anchor tuple to bound its `surfaces` field, and
// `./ui.ts` already imports `./manifest.ts`; declaring the tuple in `ui.ts` would close those two into an import
// cycle whose module-eval order decides whether the manifest schema sees the tuple at all. Nothing here imports
// another file in this package.

import { z } from "zod";

/** Where a plugin surface may MOUNT — each rides an EXISTING door-assembled family via ONE first-party
 *  contribution owned by `features/plugin`.
 *
 *  `message-footer` is the ONE PER-ROW anchor: it mounts once per COMMITTED transcript row, so its
 *  cost multiplies by transcript length and it carries its own tighter bounds — {@link PLUGIN_ANCHOR_TIERS}
 *  (static only, permanently), {@link PLUGIN_FOOTER_NODE_KIND_ALLOWED} (decoration kinds only) and the per-row
 *  caps in `./ui.ts`. Every one of those is a COMPILE-tier fact, not prose.
 *
 *  `page` and `dialog` are different in KIND from the first five:
 *   - `page` IS a mount point — the Extensions rail section's page switcher renders it in CONTENT.
 *   - `dialog` mounts NOWHERE by itself: it is a house modal a plugin OPENS during a client-initiated round-trip
 *     (`host.ui.openDialog`, whose only delivery channel is the outcome of an action/command the person just
 *     ran). A spontaneous open is therefore unspellable rather than merely refused. It shares this tuple
 *     because it shares the REGISTRATION vocabulary: it is registered, titled, tiered and spec'd exactly like
 *     every other surface, and a second axis for one member would be the parallel map the house kills. */
export const PLUGIN_SURFACE_ANCHORS = ["settings", "chat-flank", "chat-settings-section", "tool-card", "message-footer", "page", "dialog"] as const;
export type PluginSurfaceAnchor = (typeof PLUGIN_SURFACE_ANCHORS)[number];

/** A surface's `id` grammar (`host.ui.register`'s `id` and the manifest's declaration) — unique per plugin, a
 *  bounded programmatic identifier (the values-bag / registry key discipline), never arbitrary text. */
export const PLUGIN_SURFACE_ID_RE = /^[a-z][a-z0-9_]{0,40}$/;
/** The wire schema of that grammar: a plugin-local selector, never an entity id, so it carries no brand. */
export const pluginSurfaceIdSchema = z.string().regex(PLUGIN_SURFACE_ID_RE);
/** The shell label line cap (`host.ui.register`'s `title`, restated by a manifest declaration). */
export const PLUGIN_SURFACE_TITLE_MAX = 80;

/** How many surfaces ONE manifest may declare. The declaration is the approval screen's "where it appears"
 *  list, so the bound is a consent screen a person can read rather than a registration cap (a plugin may
 *  register more and declare fewer). The longest shipped plugin declares none. */
export const PLUGIN_SURFACES_MAX = 32;

/** One surface a bundle says it registers: the same `id`, `anchor` and `title` the guest passes to
 *  `host.ui.register`/`host.ui.registerFrame`. The manifest carries these because the approval screen renders
 *  from the bundle's bytes, and a surface's placement is otherwise known only to a runtime call. */
export const pluginSurfaceDeclarationSchema = z
  .object({
    id: pluginSurfaceIdSchema,
    anchor: z.enum(PLUGIN_SURFACE_ANCHORS),
    title: z.string().min(1).max(PLUGIN_SURFACE_TITLE_MAX),
  })
  .strip();
export type PluginSurfaceDeclaration = z.infer<typeof pluginSurfaceDeclarationSchema>;
