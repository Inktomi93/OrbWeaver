// DATED PROBE RECEIPTS for the direct `google-generative-ai` wire. A measured row outranks the model list's advertised
// limits, so a row here states only what a live call answered against the list's own number. The probe sent raw
// `generateContent` calls with the operator key; its capture is banked in `docs/law/google-gemini-api-surface.md`.

import type { CapabilityOverrideInput } from "@orb/contracts/inference";

export const measuredGoogleRows = [
  {
    // The list states outputTokenLimit 32768 for Carbon, below what the vendor serves.
    match: { provider: "google", wire: "google-generative-ai", model: "^(models/)?gemini-4-carbon$" },
    generation: { output: { maxTokens: { min: 1, max: 65_536 } } },
    evidence: {
      tier: "measured",
      dated: "2026-12-06",
      cite: "docs/law/google-gemini-api-surface.md, Model list fields (Probe): gemini-4-carbon lists outputTokenLimit 32768 and takes maxOutputTokens 65536 with 200; https://aistudio.google.com/docs/models/gemini-4-carbon states 65,536 output tokens per request",
    },
  },
] as const satisfies readonly CapabilityOverrideInput[];
