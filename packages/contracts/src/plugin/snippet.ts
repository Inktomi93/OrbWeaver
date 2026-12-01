import { z } from "zod";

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
    /** The guest error's class (`PluginCapabilityError`, `SyntaxError`, …), which the message alone cannot name for a
     *  reader that must tell a refused capability from a script bug (4442's sandbox refusal record). */
    errorName: z.string().exactOptional(),
  }),
]);
export type SnippetResult = z.output<typeof snippetResultSchema>;
