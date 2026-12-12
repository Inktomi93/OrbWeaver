// DATED PROBE RECEIPTS ONLY — script, date and request id — for the DIRECT anthropic-messages wire. A measured row here
// outranks the curated cell and its stated `sampling` set REPLACES the curated one, so each row states every knob the
// API honoured for its models on this wire, and a knob it refused stays unstated (D68). The probe sends each field
// alone on a `max_tokens: 4` request; a 400 naming the field is a refusal, a 400 naming a range is the span, and a 200
// is an honoured field. The capture, with every request id, is banked in `docs/law/anthropic-api-surface.md`.

import { WIRE } from "@orb/contracts/inference";
import { ANTHROPIC_SPELLING, anthropicIds } from "../models/anthropic.ts";
import { PROBABILITY } from "../ranges.ts";
import type { ShippedRowInput } from "../rows.ts";

const PROBE = "docs/law/anthropic-api-surface.md, sampler probe";

export const measuredAnthropicRows = [
  {
    match: {
      provider: "anthropic",
      wire: WIRE.anthropicMessages,
      ids: anthropicIds(({ samplers }) => samplers === "full-measured", ANTHROPIC_SPELLING.direct),
    },
    generation: {
      sampling: {
        temperature: { min: 0, max: 1 },
        topP: PROBABILITY,
        // The API refused no top_k value: 0 and 100000 both answered 200, so the span is the measured one.
        topK: { min: 0, max: 100_000 },
        stop: true,
        exclusive: [["temperature", "topP"]],
      },
      reasoning: {
        // A turn that sends thinking 400s on `temperature` other than 1 and on any `top_k`; `top_p` 0.95 to 1 rides.
        offOnlySamplers: ["temperature", "topK"],
      },
    },
    evidence: {
      dated: "2026-12-05",
      cite: `${PROBE}: temperature 0, 0.7 and 1, top_p 0 and 0.9, top_k 0, 40 and 100000 and stop_sequences each 200 on claude-sonnet-4-6 (req_011Chj2k1VJeBpkFK46TYdvE, req_011Chj2k5191UwfYegRCTzq5, req_011Chj2k6jpSfQDeMQdFBq43, req_011Chj2k8XURC4Uwx9PFH4M2), claude-opus-4-6, claude-opus-4-5-20251101 and claude-haiku-4-5-20251001 (req_011Chj2kzLsr1KTrdDKeCXYY); temperature 1.5 -> 400 'temperature: range: 0..1' (req_011Chj2k4UtBR64LeA8WBfGc); top_p 1.5 -> 400 'top_p: range: 0..1' (req_011Chj2nKz6r6w8YShC2fPfT); temperature with top_p -> 400 'cannot both be specified for this model' (req_011Chj2kA6UkA16QGAyLnZL6); offOnlySamplers, docs/law/model-matrix-anthropic.md Probe capture 2026-12-06: claude-haiku-4-5 enabled thinking + temperature -> 400 'may only be set to 1 when thinking is enabled' (req_011ChmFJK4XetsR7BpppACmF), + top_k -> 400 'must be unset when thinking is enabled' (req_011ChmFJNvCcL9QnjTPuRRq8), + top_p 0.97 -> 200 (req_011ChmFJKanK78NZJoKf9de6); claude-sonnet-4-6 adaptive + temperature -> 400 (req_011ChmFJQwjwiD1cUTTYwP83)`,
    },
  },
  {
    match: {
      provider: "anthropic",
      wire: WIRE.anthropicMessages,
      ids: anthropicIds(({ samplers }) => samplers === "stop-measured", ANTHROPIC_SPELLING.direct),
    },
    generation: {
      sampling: {
        stop: true,
      },
    },
    evidence: {
      dated: "2026-12-05",
      cite: `${PROBE}: temperature 0.7, top_p 0.9 and top_k 40 each 400 '\`<field>\` is deprecated for this model' and stop_sequences 200 on claude-opus-4-7, claude-opus-4-8, claude-opus-5 (req_011Chj2j2CwTKDr3bJiY2MMe, req_011Chj2j8fdQqHDrKpnkJCUg, req_011Chj2j9AtbVTioEtUJ4kJY, req_011Chj2j9hPXM7QnV9CrmvWt), claude-opus-5-5 (req_011Chj2imnX9LZEvvqUEPgBo, req_011Chj2iqvZ4p6sU61dRsM44), claude-sonnet-5, claude-sonnet-5-5, claude-fable-5, claude-fable-5-1, claude-fable-5-2 and claude-haiku-5-5; temperature 1, the default, answered 200 on each, so only the default value rides`,
    },
  },
] as const satisfies readonly ShippedRowInput[];
