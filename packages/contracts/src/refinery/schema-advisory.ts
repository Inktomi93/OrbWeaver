// @orb/contracts/refinery/schema-advisory — the raw-door preflight: what a schema that passes the save belt still
// costs on a hosted wire. Advisories never block. Every wire claim is the structured layer's own scrub, never a
// vendor table re-declared here; whether the bound model takes the schema is `schema-plan.ts`'s, server-side.

// One advisory class. A closed union so the editor's copy is a mapped Record and a new class cannot ship without
//  a sentence for it.
const REFINERY_ADVISORY_CODES = ["wire-bounds-stripped", "anyof-variants"] as const;
type RefineryAdvisoryCode = (typeof REFINERY_ADVISORY_CODES)[number];

// One advisory: what, where, and why it matters — in the author's terms, never the mechanism's.
export interface RefinerySchemaAdvisory {
  readonly code: RefineryAdvisoryCode;
  /** JSON-pointer-ish path to the node it is about (`#` for a whole-document accounting claim). */
  readonly path: string;
  readonly message: string;
}

// The accounting readout an author reasons about a schema's size with.
export interface RefinerySchemaStats {
  readonly properties: number;
  readonly optionalFields: number;
  readonly anyOfBlocks: number;
  readonly enums: number;
  readonly maxDepth: number;
}

export interface RefinerySchemaAssessment {
  readonly stats: RefinerySchemaStats;
  readonly advisories: readonly RefinerySchemaAdvisory[];
}
