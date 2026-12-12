// DATED PROBE RECEIPTS for the direct `google-generative-ai` wire. A measured row outranks the model list's advertised
// limits, so a row here states only what a live call answered against the list's own number. The probe sent raw
// `generateContent` calls with the operator key; its capture is banked in `docs/law/google-gemini-api-surface.md`.

import { WIRE } from "@orb/contracts/inference";
import { GOOGLE_SPELLING, googleIdsOf } from "../models/google.ts";
import type { ShippedRowInput } from "../rows.ts";

export const measuredGoogleRows = [
  {
    // The list states outputTokenLimit 32768 for Carbon, below what the vendor serves.
    match: { provider: "google", wire: WIRE.googleGenerativeAi, ids: googleIdsOf(["gemini-4-carbon"], GOOGLE_SPELLING.native) },
    generation: { output: { maxTokens: { min: 1, max: 65_536 } } },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/google-gemini-api-surface.md, Model list fields (Probe): gemini-4-carbon lists outputTokenLimit 32768 and takes maxOutputTokens 65536 with 200; https://aistudio.google.com/docs/models/gemini-4-carbon states 65,536 output tokens per request",
    },
  },
] as const satisfies readonly ShippedRowInput[];
