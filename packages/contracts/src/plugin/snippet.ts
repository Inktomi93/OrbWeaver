import { z } from "zod";
import { PLUGIN_CAPABILITIES } from "./manifest.ts";

const SNIPPET_ERROR_KINDS = ["parse", "runtime"] as const;

export const snippetResultSchema = z.union([
  z.strictObject({
    logLines: z.array(z.string()).readonly(),
    error: z.never().exactOptional(),
    errorKind: z.never().exactOptional(),
    errorLine: z.never().exactOptional(),
  }),
  z.strictObject({
    logLines: z.array(z.string()).readonly(),
    error: z.string(),
    errorKind: z.enum(SNIPPET_ERROR_KINDS).exactOptional(),
    errorLine: z.int().exactOptional(),
    /** The guest error's class (`PluginCapabilityError`, `SyntaxError`, …), as the guest named it. Display only: a guest
     *  names its own errors, so a reader that must tell a refused capability from a script bug reads the host's mark. */
    errorName: z.string().exactOptional(),
    /** The grant a capability refusal named, set only when the host itself refused the call. Absent for a script bug and
     *  for a guest that merely throws an object named `PluginCapabilityError`. */
    refusedCapability: z.enum(PLUGIN_CAPABILITIES).exactOptional(),
  }),
]);
export type SnippetResult = z.output<typeof snippetResultSchema>;
