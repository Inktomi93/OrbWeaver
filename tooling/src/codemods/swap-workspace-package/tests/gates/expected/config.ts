import pPackage from "./packages/p/package.json" with { type: "json" };

const P = "^packages/p/src/";
const OTHER = "^packages/other/src/";

export const P_AREAS = { grouping: ["backends", "plan"] } as const;

const GROUPING_DIRS = {
  server: ["entry"],
  "p": P_AREAS.grouping,
  other: [],
};

const SOURCES = ["@server", "@p", "@other"];

const LEAF_IMPORTERS = [
  "packages/server/src/x.ts",
  "packages/other/src/y.ts",
];

const HOMES = {
  "packages/p/src/present.ts": "a reason",
};

const RULES = [
  { name: "p-cake", from: "^packages/p/", allowed: "^packages/(p|other)/" },
  { name: "server-cake", from: "^packages/server/", allowed: "^packages/(server|p|other)/" },
  {
    name: "p-public-surface-only",
    from: { pathNot: [P, "^tooling/"] },
    to: { path: P, pathNot: `${P}index\\.ts$` },
  },
  {
    name: "worker-index-free",
    from: { path: `${P}backends/worker\\.ts$` },
  },
  { name: "both", from: { path: [OTHER, P] } },
];

const DOORS = [...Object.keys(pPackage.exports)];

export { DOORS, GROUPING_DIRS, HOMES, LEAF_IMPORTERS, RULES, SOURCES };
