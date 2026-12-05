import pPackage from "./packages/p/package.json" with { type: "json" };
import pNextPackage from "./packages/p-next/package.json" with { type: "json" };

const P = "^packages/p/src/";
const P_NEXT = "^packages/p-next/src/";
const OTHER = "^packages/other/src/";

export const P_NEXT_AREAS = { grouping: ["backends", "plan"] } as const;

const GROUPING_DIRS = {
  server: ["entry"],
  // The retired package's own classification.
  p: ["backends"],
  "p-next": P_NEXT_AREAS.grouping,
  other: [],
};

const SOURCES = ["@server", "@p", "@p-next", "@other"];

const LEAF_IMPORTERS = [
  "packages/server/src/x.ts",
  // Only the retired package had this file.
  "packages/p/src/gone.ts",
  // The retired package's worker stays index-free.
  "packages/p/src/backends/worker.ts",
  "packages/other/src/y.ts",
];

const HOMES = {
  "packages/p/src/present.ts": "a reason",
  "packages/p-next/src/present.ts": "a reason",
  "packages/p/src/gone.ts": "a reason the retired file had",
};

const RULES = [
  { name: "p-cake", from: "^packages/p/", allowed: "^packages/(p|other)/" },
  { name: "p-next-cake", from: "^packages/p-next/", allowed: "^packages/(p-next|other)/" },
  { name: "server-cake", from: "^packages/server/", allowed: "^packages/(server|p|other)/" },
  {
    name: "p-public-surface-only",
    from: { pathNot: [P, "^tooling/"] },
    to: { path: P, pathNot: `${P}index\\.ts$` },
  },
  {
    name: "p-next-public-surface-only",
    from: { pathNot: [P_NEXT, "^tooling/"] },
    to: { path: P_NEXT, pathNot: `${P_NEXT}index\\.ts$` },
  },
  {
    name: "worker-index-free",
    from: { path: `${P}backends/worker\\.ts$` },
  },
  { name: "both", from: { path: [OTHER, P, P_NEXT] } },
];

const DOORS = [...Object.keys(pPackage.exports), ...Object.keys(pNextPackage.exports)];

export { DOORS, GROUPING_DIRS, HOMES, LEAF_IMPORTERS, RULES, SOURCES };
