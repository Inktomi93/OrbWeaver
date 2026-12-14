import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

export const worldEntryIdInputSchema = z.strictObject({ entryId: typeIdSchema(ID_PREFIX.worldEntry) });
