import { captureTargetSchema } from "@orb/contracts/debug";
import { z } from "zod";

/** The cap on a scope write's body: an arm body is one target and a count, so anything near this is not one. */
export const WIRE_CAPTURE_SCOPE_MAX_BODY_BYTES = 4096;

/** The most turns one scoped capture may be armed for: a scope is a bounded look at a route, never a standing tap. */
const WIRE_CAPTURE_ARM_TURNS_MAX = 100;

/** The `POST /api/_debug/wire/capture/arm` body: capture the target's next `turns` turns. */
export const wireCaptureArmInputSchema = z.strictObject({ target: captureTargetSchema, turns: z.int().min(1).max(WIRE_CAPTURE_ARM_TURNS_MAX) });
