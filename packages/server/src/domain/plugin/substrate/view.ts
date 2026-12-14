import type { PluginBundleReview, PluginReachWidening } from "@orb/contracts/plugin";
import { PLUGIN_CAPABILITIES, pluginManifestSchema, pluginViewSchema, providerIdListSchema } from "@orb/contracts/plugin";
import { z } from "zod";

const pluginReachWideningSchema = z.strictObject({
  capabilities: z.array(z.enum(PLUGIN_CAPABILITIES)).readonly(),
  netHosts: z.array(z.string()).readonly(),
  providerIds: providerIdListSchema,
  changedProviderIds: providerIdListSchema,
  matchAutomationEvents: z.boolean(),
}) satisfies z.ZodType<PluginReachWidening>;

export const pluginBundleReviewSchema: z.ZodType<PluginBundleReview> = z.strictObject({
  manifest: pluginManifestSchema,
  installed: pluginViewSchema.nullable(),
  widening: pluginReachWideningSchema.nullable(),
});
