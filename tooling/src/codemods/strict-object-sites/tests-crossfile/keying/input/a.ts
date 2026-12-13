import { z } from "zod";
export const kept = z.object({ a: z.string() });
export const closed = z.object({ b: z.string() });
