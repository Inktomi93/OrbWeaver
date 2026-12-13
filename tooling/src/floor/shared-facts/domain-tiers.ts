// Every server domain's tier, lowest first, as `docs/plans/package-and-domain-layering/design.md` rules it. A row names a
// path under `packages/server/src/domain/`: a bare folder, or a sub-path of a folder the plan splits before the split
// lands (admin guards, the assets gallery, the stats ledger, chat's room turns); the longest matching row wins.
//
// - A rank is the tier, then the band inside it. A use edge is lawful only from a higher rank to a lower one: two
//   domains of one rank never use each other. An implement edge (a domain fills a port another declares) is lawful at
//   any rank.
// - The entities tier is banded: regex and world-info sit below character and preset, so codec edges inside the tier
//   are judged.
// - `enforced` turns a tier's dependency-cruiser rules from report-only into errors. Set it only when the compose census
//   (`tooling/src/unwired/graph/tiers.ts`) reads zero refused edges for the tier; never list a known violation.
// - A domain folder no row places is `unplaced`: the census reports its edges, and once any tier is enforced the
//   placement rule in `.dependency-cruiser.ts` refuses the folder.

const DOMAIN_TIER_NAMES = ["base", "entities", "rooms", "features", "turns", "host", "aggregators"] as const;
type DomainTierName = (typeof DOMAIN_TIER_NAMES)[number];

/** One tier: its bands, lowest first, each a list of domain paths, and whether its rules are on. */
interface DomainTier {
  readonly tier: DomainTierName;
  readonly enforced: boolean;
  readonly bands: readonly (readonly string[])[];
}

/** The server domain tiers, lowest first. */
export const DOMAIN_TIERS = [
  {
    tier: "base",
    enforced: false,
    bands: [["sessions", "credentials", "admin/guard.ts", "workloads", "notifications", "tool-use", "tag", "assets", "settings", "stats/write/"]],
  },
  {
    tier: "entities",
    enforced: false,
    bands: [
      ["regex", "world-info"],
      [
        "character",
        "persona",
        "preset",
        "connection",
        "embeddings",
        "search",
        // The character-aware gallery verbs leave the assets store for an entities-tier domain.
        "assets/verbs/add-to-gallery.ts",
        "assets/verbs/export-gallery.ts",
        "assets/verbs/import-gallery.ts",
        "assets/verbs/backfill-avatars.ts",
        "assets/verbs/list-gallery.ts",
        "assets/verbs/remove-from-gallery.ts",
      ],
    ],
  },
  { tier: "rooms", enforced: false, bands: [["chat"]] },
  { tier: "features", enforced: false, bands: [["buddy", "refinery", "discovery", "imagery", "rpg", "databank", "automation", "roster-preset"]] },
  {
    tier: "turns",
    enforced: false,
    // Assembly, memory and compaction run a turn in a room, a tier above chat's rooms.
    bands: [
      [
        "chat/assembly/",
        "chat/memory/",
        "chat/engine/",
        "chat/verbs/compaction.ts",
        "chat/verbs/memory-search.ts",
        "chat/verbs/memory-strikes.ts",
        "chat/verbs/turn.ts",
      ],
    ],
  },
  { tier: "host", enforced: false, bands: [["plugin"]] },
  { tier: "aggregators", enforced: false, bands: [["import", "export", "share", "admin", "stats"]] },
] as const satisfies readonly DomainTier[];

/** Where a domain path sits: its tier and band indexes, the row that placed it, and the folder it lives in. */
export interface DomainRank {
  readonly tier: DomainTierName;
  readonly tierIndex: number;
  readonly band: number;
  readonly row: string;
  readonly folder: string;
}

const DOMAIN_ROOT = "packages/server/src/domain/";

const ROWS: readonly Omit<DomainRank, "folder">[] = DOMAIN_TIERS.flatMap(({ tier, bands }, tierIndex) =>
  bands.flatMap((rows, band) => rows.map((row) => ({ tier, tierIndex, band, row }))),
);

// A bare folder row matches the folder and everything in it; a sub-path row matches itself and, ending in `/`, below it.
const covers = (row: string, path: string): boolean => path === row || path.startsWith(row.endsWith("/") || row.endsWith(".ts") ? row : `${row}/`);

/** The folder a repository path sits in under the domain tier, or null outside it. */
export function domainFolderOf(path: string): string | null {
  if (!path.startsWith(DOMAIN_ROOT)) {
    return null;
  }
  const rest = path.slice(DOMAIN_ROOT.length);
  const slash = rest.indexOf("/");
  return slash === -1 ? null : rest.slice(0, slash);
}

/** The rank of a repository path under `packages/server/src/domain/`, by its longest matching row; null when no row
 *  places it or it sits outside the domain tier. */
export function domainRankOf(path: string): DomainRank | null {
  const folder = domainFolderOf(path);
  if (folder === null) {
    return null;
  }
  const inside = path.slice(DOMAIN_ROOT.length);
  const found = ROWS.filter(({ row }) => covers(row, inside)).toSorted((a, b) => b.row.length - a.row.length)[0];
  return found === undefined ? null : { ...found, folder };
}

/** Whether rank `a` sits strictly below rank `b`. */
export const ranksBelow = (a: DomainRank, b: DomainRank): boolean => a.tierIndex < b.tierIndex || (a.tierIndex === b.tierIndex && a.band < b.band);

/** Every domain folder a bare row places, in tier order, with its rank. The ports-tier rules are built per folder. */
export const PLACED_FOLDERS: readonly Omit<DomainRank, "folder">[] = ROWS.filter(({ row }) => !row.includes("/"));
