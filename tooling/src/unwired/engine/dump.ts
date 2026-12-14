// A built graph written to disk and read back, so a run can analyse a graph without building one. The dump names when
// and from which commit it was built and the role sites its build kept; a dump in another format is refused, never read
// field by field, and a reader asking for role sites the build did not keep is refused, since it would read none.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { deserialize, serialize } from "node:v8";
import { z } from "zod";
import { runGit } from "../../floor/git/git.ts";
import type { Graph } from "./build.ts";
import { NO_ROLES, withRoles } from "./roles.ts";
import type { BuildSession, GraphFacts, MemberRoles } from "./state.ts";

/** The dump format this build writes and reads. Raise it with any change to {@link Graph}, {@link GraphFacts} or {@link KeptSites}. */
export const GRAPH_DUMP_FORMAT = 25;

/** Which role sites a build keeps: every site of a declaration under a prefix, every production member's, and the homes
 *  whose own sites only declare. */
export type KeptSites = Pick<BuildSession, "siteFiles" | "memberSites" | "declaringHomes">;

/** When and from which commit a dump was built; `head` is null outside a git checkout. */
export interface DumpStamp {
  readonly builtAt: string;
  readonly head: string | null;
}

const DumpFormat = z.object({ format: z.number() }).strip();

const DumpEnvelope = z.strictObject({
  format: z.number(),
  builtAt: z.string(),
  head: z.string().nullable(),
  sites: z.strictObject({ siteFiles: z.array(z.string()), memberSites: z.boolean(), declaringHomes: z.array(z.string()) }),
  // The format stamp is the graph's shape check: this module is the dump's only writer.
  graph: z.custom<Graph>((value) => typeof value === "object" && value !== null && "facts" in value && "files" in value),
});

// The facts alone, without the build state's world: each field named, so a new fact fails here until it is carried.
const plainFacts = (facts: GraphFacts): GraphFacts => ({
  decls: facts.decls,
  run: facts.run,
  typ: facts.typ,
  doc: facts.doc,
  roles: facts.roles,
  homeFreeRoles: facts.homeFreeRoles,
  buildReads: facts.buildReads,
  roleSites: facts.roleSites,
  parameterHomes: facts.parameterHomes,
  memberKeyNames: facts.memberKeyNames,
  copyOnlyWrites: facts.copyOnlyWrites,
  mergedOver: facts.mergedOver,
  flows: facts.flows,
  columnFlows: facts.columnFlows,
  doorReads: facts.doorReads,
  unseenCalls: facts.unseenCalls,
  hostSupplied: facts.hostSupplied,
  bindings: facts.bindings,
  unpairedReceivers: facts.unpairedReceivers,
  computedLoads: facts.computedLoads,
  unreadRouteParams: facts.unreadRouteParams,
  twins: facts.twins,
  overrides: facts.overrides,
  checks: facts.checks,
  derivations: facts.derivations,
  stateParts: facts.stateParts,
  cssNames: facts.cssNames,
  pins: facts.pins,
  danglingDocs: facts.danglingDocs,
  lostReads: facts.lostReads,
  counts: facts.counts,
  peaks: facts.peaks,
  roots: { modules: facts.roots.modules, keepTags: facts.roots.keepTags },
  unionHomes: facts.unionHomes,
  inlineUnions: facts.inlineUnions,
  registrySites: facts.registrySites,
  serverNames: facts.serverNames,
  lostCauses: facts.lostCauses,
  libraryLandings: facts.libraryLandings,
  rowRefusals: facts.rowRefusals,
  untiedGuestCalls: facts.untiedGuestCalls,
  guestHandled: facts.guestHandled,
  productModules: facts.productModules,
});

function headOf(root: string): string | null {
  const git = runGit(root, ["rev-parse", "HEAD"]);
  return git.status === 0 ? git.stdout.trim() : null;
}

/** Write `graph` to `path`, stamped with `builtAt`, the checkout's HEAD and the role sites its build kept. */
export function writeDump(path: string, root: string, graph: Graph, built: { readonly at: Date; readonly sites: KeptSites }): DumpStamp {
  const stamp = { builtAt: built.at.toISOString(), head: headOf(root) };
  const { siteFiles, memberSites, declaringHomes } = built.sites;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    serialize({ format: GRAPH_DUMP_FORMAT, ...stamp, sites: { siteFiles, memberSites, declaringHomes }, graph: { ...graph, facts: plainFacts(graph.facts) } }),
  );
  return stamp;
}

// The role sites `wanted` names that a build keeping `kept` did not keep, each named for the refusal.
function sitesNotKept(wanted: KeptSites, kept: KeptSites): readonly string[] {
  return [
    ...(wanted.memberSites && !kept.memberSites ? ["every production member's sites"] : []),
    ...wanted.siteFiles.filter((prefix) => !kept.siteFiles.includes(prefix)).map((prefix) => `the sites under ${prefix}`),
    ...wanted.declaringHomes.filter((home) => !kept.declaringHomes.includes(home)).map((home) => `the declaring home ${home}`),
  ];
}

/** The graph a dump holds, its role sets interned again as a build interns them.
 *  @throws When the dump was written in another format, or its build kept fewer role sites than `wanted`. */
export function readDump(path: string, wanted: KeptSites): { readonly graph: Graph; readonly stamp: DumpStamp } {
  const stored: unknown = deserialize(readFileSync(path));
  // the format is read first: a dump another format wrote need not have this envelope's shape
  const { format } = DumpFormat.parse(stored);
  if (format !== GRAPH_DUMP_FORMAT) {
    throw new Error(`${path}: a graph dump in format ${String(format)}; this build reads format ${String(GRAPH_DUMP_FORMAT)}. Build it again with --dump.`);
  }
  const { builtAt, head, sites, graph } = DumpEnvelope.parse(stored);
  const missing = sitesNotKept(wanted, sites);
  if (missing.length > 0) {
    throw new Error(
      `${path}: the build that wrote this dump did not keep ${missing.join(", ")}. Build it again with \`pnpm unwired all --dump\`, asking every lens.`,
    );
  }
  const roles = new Map(
    [...graph.facts.roles].map(
      ([key, { product, other, write, outsideRead }]) =>
        [key, { product: withRoles(NO_ROLES, product), other: withRoles(NO_ROLES, other), write, outsideRead }] as const,
    ),
  );
  const interned = ({ product, other, write, outsideRead }: MemberRoles): MemberRoles => ({
    product: withRoles(NO_ROLES, product),
    other: withRoles(NO_ROLES, other),
    write,
    outsideRead,
  });
  const homeFreeRoles = new Map([...graph.facts.homeFreeRoles].map(([key, value]) => [key, value === null ? null : interned(value)] as const));
  return { graph: { ...graph, facts: { ...graph.facts, roles, homeFreeRoles } }, stamp: { builtAt, head } };
}
