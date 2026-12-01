// The BUDDY BUILD STEP one provider call belongs to (4442/4443): the build's workload id and the step number the loop
// is on. ONE value is the key everywhere — the request capture, the outcome row and the build trace's own records — so
// a step's model call is attributable without a chat id, which a build has none of.
//
// WHY IT LIVES IN THE INFERENCE VOCABULARY, NOT THE DEBUG CONTRACT: the request and the capture ENTRY carry it, and
// `@orb/inference` must not import the host's debug surface (the same reason `WireCaptureSink` restates its entry
// rather than importing `WireCapture`). `@orb/contracts/debug` and `@orb/contracts/buddy` both read it from here.

import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

/** `runId` is the build row's workload id, which a resumed build keeps, so a continue lands on the same build, and
 *  `step` is the loop's 1-based step number — the same number the build's stop marker names. */
export const buddyStepRefSchema = z.strictObject({
  runId: typeIdSchema(ID_PREFIX.workload),
  step: z.int().positive(),
});
export type BuddyStepRef = z.infer<typeof buddyStepRefSchema>;
