// The one spelling of the capability evidence ladder. Every synthesis fold reads this order; nothing re-spells it.
// Higher tiers override only the fields they state.
//
//   declared      — the connection's own block: the user's box is the truth about the user's box. Wins over
//                   a dated measurement with a `declared_overrides_measured` warning naming the field.
//   measured      — a dated probe measurement.
//   advertised    — a catalog row, daemon row or `/v1/models` window.
//   curated       — the shipped curated rows, cited.
//   sibling-route — the same model's listing on another route's persisted catalog, generation leaves only.
//   kind-floor    — the canonical per-kind capability floor used by synthesis.

export const EVIDENCE_TIERS = ["declared", "measured", "advertised", "curated", "sibling-route", "kind-floor"] as const;
export type EvidenceTier = (typeof EVIDENCE_TIERS)[number];
