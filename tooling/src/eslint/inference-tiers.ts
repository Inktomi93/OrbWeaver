// Every area directly under `packages/inference/src/`, top tier first: an area imports only the areas below it, so a new
// area takes a tier and a module shape in one row. `.dependency-cruiser.ts` builds the tier rules and the area check
// from it, and `eslint.config.ts` reads which files are doors from it.
//
// A grouping area's files are each a module; a directory area is one module behind its front door. Each `contract/`
// file is its own module, as each ui `lib/` file is: the package's internal type home is its files, and the barrel stays
// the deliberate subset the package root forwards. `backends/` holds one module per wire plus the dispatch point. The
// per-axis planners are doors too: a caller names the planner it needs, so `plan/index.ts` would be a hand-kept list
// (ADR 0015's ruled third exception).

/** One inference area, its module shape and, where its tier needs one, the reason the tier holds. */
export interface InferenceTier {
  readonly area: string;
  readonly shape: "grouping" | "directory";
  readonly comment?: string;
}

/** The inference areas, top tier first. */
export const INFERENCE_TIERS = [
  { area: "roles", shape: "directory" },
  { area: "resolve", shape: "directory" },
  { area: "route", shape: "directory" },
  { area: "catalog", shape: "directory" },
  { area: "backends", shape: "grouping", comment: "A wire sends the plan; it reads the floor and nothing in the shell." },
  { area: "plan", shape: "grouping", comment: "The floor is pure: it reads kit and contracts, never a wire or the shell." },
  { area: "capability", shape: "directory" },
  { area: "identity", shape: "directory" },
  { area: "contract", shape: "grouping" },
] as const satisfies readonly InferenceTier[];

/** The areas of one module shape, in tier order. */
export const inferenceAreas = (shape: InferenceTier["shape"]): string[] => INFERENCE_TIERS.filter((tier) => tier.shape === shape).map(({ area }) => area);
