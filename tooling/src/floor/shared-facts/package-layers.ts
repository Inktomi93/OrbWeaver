// The internal cakes of the packages below the server, lowest first. `.dependency-cruiser.ts` generates one rule per
// band from each table. A table whose generated rules are not yet at zero carries `enforced: false`, and its rules
// report as warnings until the owning item lands.

import type { CakeBand } from "./packages.ts";

/** One package's internal cake: its bands, and whether its rules are errors yet. */
export interface PackageLayers {
  readonly bands: readonly CakeBand[];
  readonly enforced: boolean;
}

/** The ui areas under `packages/ui/src/`: tokens, lib, art, primitives, then the groups as peers. `fonts/` and
 *  `styles/` hold no TypeScript and sit on top. */
export const UI_AREAS = {
  enforced: true,
  bands: [
    { members: ["tokens"] },
    { members: ["lib"] },
    { members: ["art"] },
    { members: ["primitives"] },
    { members: ["layout", "charts", "markdown", "stream", "content", "code-editor", "diff", "fuzzy-search"], independent: true },
    { members: ["fonts", "styles"] },
  ],
} as const satisfies PackageLayers;

/** The contracts modules under `packages/contracts/src/` (owner ruling, table A): the base vocabulary, inference,
 *  preset, chat, the feature modules, then the aggregators. */
export const CONTRACTS_TIERS = {
  enforced: false,
  bands: [
    {
      members: [
        "identity",
        "rpc",
        "prose-slot",
        "versioned-config",
        "card-face",
        "theme",
        "tag",
        "uploads",
        "word-lists",
        "events",
        "extraction",
        "assets",
        "session",
        "diagnostics",
        "tool-use",
      ],
    },
    { members: ["inference", "providers", "credentials", "role-clients"] },
    { members: ["preset"] },
    { members: ["chat"] },
    {
      members: [
        "auth-config",
        "automation",
        "buddy",
        "character",
        "databank",
        "discovery",
        "embeddings",
        "imagery",
        "notifications",
        "persona",
        "plugin",
        "refinery",
        "regex",
        "roster-preset",
        "rpg",
        "search",
        "world-info",
      ],
    },
    { members: ["settings", "settings-catalog", "workloads", "prose", "refusal", "stream", "portability", "import", "stats", "debug", "user-bus", "index.ts"] },
  ],
} as const satisfies PackageLayers;

/** The db layers under `packages/db/src/` (owner ruling): the DDL builders, the schema, the driver contract, the query
 *  helpers, the client outside its driver, tenancy, then the door and the migrations. */
export const DB_TIERS = {
  enforced: false,
  bands: [
    { members: ["custom-types"] },
    { members: ["schema", "buddy"] },
    { members: ["client/driver"] },
    { members: ["query"] },
    { members: ["client"] },
    { members: ["tenancy"] },
    { members: ["index.ts", "migrations"] },
  ],
} as const satisfies PackageLayers;
