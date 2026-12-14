import type { PluginQuietOptions, PluginQuietSchema, PluginWorldEntryUpsert } from "@orb/contracts/plugin";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { ENTRY_POSITIONS } from "@orb/kit/world-info";
import { z } from "zod";

/** {@link PluginWorldEntryUpsert} as the sandbox boundary reads it: guest data, parsed on both sides of the broker. */
export const pluginWorldEntryUpsertSchema = z
  .object({
    bookId: typeIdSchema(ID_PREFIX.worldBook),
    entryKey: z.string(),
    keys: z.array(z.string()).readonly(),
    contentTemplate: z.string(),
    position: z.enum(ENTRY_POSITIONS).exactOptional(),
  })
  .strip() satisfies z.ZodType<PluginWorldEntryUpsert>;

/** The most results one `search.documents` call returns. A guest-supplied limit is clamped to this;
 *  an unbounded page is an unbounded read of the installer's corpus per call (the `listMessages` limit posture). */
export const PLUGIN_SEARCH_RESULTS_MAX = 20;

/** The most strings one `character.findCardData` call may name, and the most distinct stamps it answers with. An
 *  over-long list is refused rather than clipped: a clipped lookup would read as "not in the library". */
export const PLUGIN_CARD_DATA_FIND_MAX = 64;

/** The most images one `llm.quiet` call may attach. Four is the
 *  `generateImageActionArgsSchema` fan-out clamp read from the other direction — a caption pass looks at a
 *  handful of pictures, and an unbounded list is an unbounded read of the installer's CAS per call. */
export const PLUGIN_QUIET_IMAGES_MAX = 4;

const pluginQuietSchemaSchema = z
  .object({
    name: z.string(),
    description: z.string().exactOptional(),
    schema: z.record(z.string(), z.unknown()),
  })
  .strip() satisfies z.ZodType<PluginQuietSchema>;

/** {@link PluginQuietOptions} as the app process reads it from the broker. The image cap is here as well as in the
 *  membrane's projection: the membrane runs in the broker, so its clamp bounds a guest and never a broker. */
export const pluginQuietOptionsSchema = z
  .object({
    schema: pluginQuietSchemaSchema.exactOptional(),
    imageAssetIds: z.array(z.string()).max(PLUGIN_QUIET_IMAGES_MAX).readonly().exactOptional(),
  })
  .strip() satisfies z.ZodType<PluginQuietOptions>;
