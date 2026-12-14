// Where a path sits in the tree's package and server-tier layout. It loads no compiler, so the TypeScript 7.1 graph
// reads it without the TypeScript 6 compiler the port rules run on (D357).

import type { CakeBand } from "./packages.ts";

/** Server tiers in import order: a member may derive only from a tier at or before its own. The ports tier sits below the
 *  domains that use and fill it and above infra (Core-0 §3, D367); which domain may use which ports file is
 *  DOMAIN_TIERS' rank, not this order. */
export const SERVER_TIERS = ["primitives", "foundation", "infra", "ports", "domain", "transport", "entry"] as const;
export type ServerTier = (typeof SERVER_TIERS)[number];

/** The composition root's layers under `entry/` (Core-0 §3), lowest first: auth with the flag and gate files, the
 *  HTTP contract, the import pipeline, the HTTP registrars, the app, boot, compose, then the process files. */
export const SERVER_ENTRY_LAYERS = [
  { members: ["auth", "node-flags.ts", "rate-limit-gate.ts", "check-media.ts"] },
  { members: ["contract"] },
  { members: ["import"] },
  { members: ["http"] },
  { members: ["app.ts"] },
  { members: ["boot"] },
  { members: ["compose"] },
  { members: ["lifecycle.ts", "reset-owner-password.ts"] },
  { members: ["index.ts"] },
] as const satisfies readonly CakeBand[];
// The workspace packages below the server, in the order their package.json dependencies allow.
const PACKAGE_RANK: Readonly<Record<string, number>> = { kit: 0, contracts: 1, db: 2, inference: 2 };
const SERVER_BASE_RANK = 3;

// A path absolute or repository-relative: the graph keeps relative files, ESLint hands absolute ones.
const SOURCE_PATH = /(?:^|\/)packages\/([^/]+)\/src\/(.+)$/u;
const SERVER_PATH = /^([^/]+)\/(?:([^/]+)\/)?/u;

/** Where a declaration lives: its package, its server tier and its domain, when it has them. */
export interface Placement {
  readonly pkg: string;
  readonly tier: ServerTier | null;
  readonly domain: string | null;
}

/** Where a path in the tree's own package layout lives. A program's file goes through `placementOfSource`
 *  (tooling/src/eslint/port-ownership/restated-port.ts), which first turns away a library's file. */
export function placementOf(fileName: string): Placement | null {
  const source = SOURCE_PATH.exec(fileName.replaceAll("\\", "/"));
  if (source === null) {
    return null;
  }
  const [, pkg = "", rest = ""] = source;
  if (pkg !== "server") {
    return { pkg, tier: null, domain: null };
  }
  const [, top = "", area] = SERVER_PATH.exec(rest) ?? [];
  const tier = SERVER_TIERS.find((name) => name === top) ?? null;
  return { pkg, tier, domain: tier === "domain" ? (area ?? null) : null };
}

/** A rank for "lower tier": kit, contracts, db and inference, then the server tiers in order. Other packages
 *  (client, ui) rank with kit's consumers and never derive across each other. */
export function tierRank(placement: Placement): number {
  if (placement.tier !== null) {
    return SERVER_BASE_RANK + SERVER_TIERS.indexOf(placement.tier);
  }
  return PACKAGE_RANK[placement.pkg] ?? SERVER_BASE_RANK + SERVER_TIERS.length;
}

// A server ports file: `ports/<domain>.ts`, the domain's use ports, or `ports/<domain>.needs.ts`, its needs (D367).
const PORTS_FILE = /^packages\/server\/src\/ports\/(?<domain>[^/.]+)(?<needs>\.needs)?\.ts$/u;

/** The ports file a repository path is: the domain it serves and whether it holds the domain's needs; null for any other path. */
export function portsFileOf(path: string): { readonly domain: string; readonly needs: boolean } | null {
  const groups = PORTS_FILE.exec(path)?.groups;
  const domain = groups?.["domain"];
  return domain === undefined ? null : { domain, needs: groups?.["needs"] !== undefined };
}
