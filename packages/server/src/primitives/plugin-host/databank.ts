import type { CreateFromTextParams } from "@orb/contracts/databank";
import { DATABANK_NAME_MAX } from "@orb/contracts/databank";
import { z } from "zod";

const DATABANK_TEXT_MIN = 1;
/** A text document as a caller hands it to `createFromText`: the tRPC door and the plugin `databank.ingest` bridge
 *  both parse with it, so a plugin ingests only what the app's own door accepts. */
export const databankTextDocumentSchema = z.strictObject({
  name: z.string().min(1).max(DATABANK_NAME_MAX),
  text: z.string().min(DATABANK_TEXT_MIN),
}) satisfies z.ZodType<Pick<CreateFromTextParams, "name" | "text">>;
