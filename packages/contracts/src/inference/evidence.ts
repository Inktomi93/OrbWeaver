// THE ONE spelling of the capability evidence ladder (§6.2). Every synthesis fold reads this order;
// nothing re-spells it. Higher tiers override only the fields they state — except `family-floor`, which
// ORs in (adds, never subtracts).
//
//   declared      — the CONNECTION's own block: the user's box is the truth about the user's box. Wins over
//                   a dated measurement WITH a `declared_overrides_measured` warning naming the field.
//   measured      — a probe receipt: dated, named script.
//   advertised    — a catalog row / daemon row / `/v1/models` window.
//   curated       — the shipped JSON rows, cited.
//   sibling-route — the same model's listing on another route's persisted catalog, generation leaves only.
//   family-floor  — code, OR semantics only (the family-floor step in `capability/synthesize.ts`: OR's catalog
//                   omits `structured_outputs` for Claude, so a Claude id gets tools/structured OR-ed in).
//   kind-floor    — the canonical per-kind capability floor used by synthesis.

import { z } from "zod";

export const EVIDENCE_TIERS = ["declared", "measured", "advertised", "curated", "sibling-route", "family-floor", "kind-floor"] as const;
export type EvidenceTier = (typeof EVIDENCE_TIERS)[number];
export const evidenceTierSchema = z.enum(EVIDENCE_TIERS) satisfies z.ZodType<EvidenceTier>;
