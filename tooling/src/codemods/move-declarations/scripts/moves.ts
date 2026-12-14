// The plan, the module statements a scan reports, and the join that turns both with the survey into edit orders, or
// into the refusals that stop the run before it writes anything.
//
// - A row is a top-level declaration's ledger row key, `<path>:<Name>`, and `to` the file it moves into. Rows of one
//   source file bound for one destination move as a group, with the private helpers only they read.
// - A module exposes a moved name when it declares it, re-exports it by name, or re-exports `*` from a module that
//   exposes it. Each re-export by name of a moved name is dropped; each importer of an exposing module is repointed at
//   the destination by `move-import-names`.
// - An importer in another module of the same package is spelled through that module's front door, which gains the
//   re-export. Another package's importer is refused when its door lacks the name: that door is the package's API.
// - A move is refused when the destination is another domain's internals for an importer or a needed import, when an
//   importer or a needed import would climb to a higher package or server tier, when a needed import climbs
//   `DOMAIN_TIERS` into a ports file of the same or a higher rank, when a server importer at or below the domain tier
//   would reach a domain, when the destination already binds a moving name or a name its arriving imports bind, when an
//   importer would import its own importer back, or when a dynamic import names it.
// - A move is refused as `ports-import` when any import it writes into a server ports file breaks D367: "A ports file
//   imports types only from `@orb/contracts`, `@orb/kit`, `packages/server/src/primitives/` and a ports file of a
//   strictly lower `DOMAIN_TIERS` rank, use or needs." A ports file is its own module, so a domain imports it as
//   `#src/ports/<domain>.ts`. A move that puts a value declaration into a ports file is refused as `ports-value`: the
//   tier holds types only (Core-0 §3). A name the moving text reads only as a type, `typeof` included, is imported as one.
// - A planned name the source still reads is imported back from the destination, spelled as any importer of that
//   package spells it. It is refused as `kept-reader` when the source may not import the destination, or when the
//   destination imports the source, since the two would import each other.
// - A move never founds a db schema module: the schema barrel and the producer-domain naming rule (Tier-1-DB.md) own
//   that layout, so the run refuses before it writes a module neither knows.

import type { DomainRank } from "../../../floor/shared-facts/domain-tiers.ts";
import { domainFolderOf, domainRankOf, ranksBelow } from "../../../floor/shared-facts/domain-tiers.ts";
import { placementOf, tierRank } from "../../../floor/shared-facts/placement.ts";
import type { PlanReader } from "../../lib/plan.ts";
import { PlanError, planField, planList, planObject, planText, readPlan } from "../../lib/plan.ts";
import { splitRowKey } from "../../lib/site-key.ts";
import { packageOf, planTarget } from "../../lib/specifier.ts";
import type { DoorExport } from "./modules.ts";
import { bindsName, declaringFile, namesOwnPackage, resolveModule, spellForTest, spellThroughDoor, suiteSubjects } from "./modules.ts";
import type { Departure, NeededImport, SourceRefusal } from "./source.ts";

/** One planned move. */
export interface Move {
  readonly row: string;
  readonly path: string;
  readonly name: string;
  readonly to: string;
}

const PLAIN_NAME = /^[A-Za-z_$][\w$]*$/u;

const readMove: PlanReader<Move> = (value, at) => {
  const entry = planObject(value, at);
  const row = planField(entry, at, "row", planText);
  const split = splitRowKey(row);
  if (split === undefined || !PLAIN_NAME.test(split.declaration)) {
    throw new PlanError(`${at}.row`, "a top-level declaration's row key, <path>:<Name>");
  }
  return { row, path: split.path, name: split.declaration, to: planField(entry, at, "to", planText) };
};

/** The plan: its moves, a row listed twice refused. */
export const readMoves: PlanReader<readonly Move[]> = (value, at) => {
  const moves = planField(planObject(value, at), at, "moves", planList(readMove));
  const seen = new Set<string>();
  for (const [index, move] of moves.entries()) {
    if (seen.has(move.row)) {
      throw new PlanError(`${at === "" ? "" : `${at}.`}moves[${String(index)}].row`, `a row no other move lists (${move.row})`);
    }
    seen.add(move.row);
  }
  return moves;
};

export const readMovesFile = (path: string): readonly Move[] => readPlan(path, readMoves);

/** What a survey reports for one source file and destination. */
export interface SurveyedGroup {
  readonly file: string;
  readonly to: string;
  readonly departure: Departure;
}

/** One name a module statement imports or re-exports: the name it reads and the name it binds or exports. */
export interface StatementName {
  readonly imported: string;
  readonly local: string;
  readonly typeOnly: boolean;
}

/** An import, a named re-export, a `*` re-export or a dynamic import a scan reports, with the file its specifier names. */
export interface ScannedStatement {
  readonly file: string;
  readonly kind: "import" | "export" | "export-star" | "dynamic";
  readonly specifier: string;
  readonly target: string | null;
  readonly names: readonly StatementName[];
}

/** Why the join refuses a group, beside the survey's own refusals. */
export const JOIN_REFUSALS = [
  "unspellable-import",
  "cross-domain-import",
  "upward-edge",
  "cross-domain-importer",
  "importer-needs-door",
  "dynamic-importer",
  "name-taken",
  "cycle",
  "new-schema-module",
  "private-crossing",
  "kept-reader",
  "ports-import",
  "ports-value",
] as const;
export type JoinRefusal = (typeof JOIN_REFUSALS)[number];

/** One row's end: moved, or refused with the evidence. */
export interface RowOutcome {
  readonly row: string;
  readonly outcome: "moved" | SourceRefusal | JoinRefusal;
  readonly detail: string;
}

/** A specifier of a moved name a file drops. */
export interface DropOrder {
  readonly name: string;
  readonly sources: readonly string[];
  readonly from: "import" | "export";
}

/** One file's orders for the edit pass. */
export interface FileOrders {
  /** Source groups that leave this file, by destination. */
  readonly departs: readonly string[];
  /** Text this file gains, with the import lines it needs. */
  readonly arrives: { readonly text: string; readonly imports: readonly ImportLine[]; readonly names: readonly string[] } | null;
  /**
   * Re-export or import specifiers of a moved name to drop: the name, the files their specifier may name, and the
   * statement kind, so a file's re-export leaves without its own import of the same name.
   */
  readonly drops: readonly DropOrder[];
  /** Import lines this file gains beside any arriving text: the moved names its own staying code reads back. */
  readonly imports: readonly ImportLine[];
  /** Re-exports this door barrel gains, so moved code in another package can import a name through it. */
  readonly reexports: readonly { readonly name: string; readonly from: string; readonly typeOnly: boolean }[];
}

/** One import the destination needs, spelled for it. */
export interface ImportLine {
  readonly specifier: string;
  readonly imported: string;
  readonly local: string;
  readonly typeOnly: boolean;
}

/** One `move-import-names` move. */
export interface ImportMove {
  readonly from: string;
  readonly to: string;
  readonly names: Readonly<Record<string, string>>;
  readonly files: readonly string[];
}

/** A site the key pass keys in one file: the moved name as the file binds it, and the row it belongs to. */
export interface KeyOrder {
  readonly row: string;
  readonly local: string;
  /** The declaring file keys the declaration by its row key; another file keys an import or export specifier. */
  readonly declares: boolean;
}

export interface Joined {
  readonly outcomes: readonly RowOutcome[];
  readonly orders: Readonly<Record<string, FileOrders>>;
  readonly creates: Readonly<Record<string, string>>;
  readonly importMoves: readonly ImportMove[];
  readonly keys: Readonly<Record<string, readonly KeyOrder[]>>;
  /** Suites that travel with the code they test, old path to mirror path: the plan `move-module-files` reads. */
  readonly suites: Readonly<Record<string, string>>;
}

const PORTS = /^packages\/server\/src\/ports\/(?<domain>[^/.]+)\.ts$/u;
// Any server ports file: a domain's use ports or its needs.
const PORTS_FILE = /^packages\/server\/src\/ports\/[^/]+\.ts$/u;
// D367's import clause, quoted whole in each refusal.
const PORTS_IMPORT_RULE =
  "D367: A ports file imports types only from `@orb/contracts`, `@orb/kit`, `packages/server/src/primitives/` and a ports file of a strictly lower `DOMAIN_TIERS` rank, use or needs.";
// The domain a server ports file serves, its use ports or its needs.
const PORTS_DOMAIN = /^packages\/server\/src\/ports\/(?<domain>[^/.]+)(?:\.needs)?\.ts$/u;
// Core-0 §3's line for the ports tier, quoted whole in each refusal of a value.
const PORTS_HOLD_RULE = "Core-0 §3: ports/ holds op and port TYPES passed between domains, one file per domain in DOMAIN_TIERS order (D367)";
const PORTS_READ_PACKAGES = ["@orb/contracts", "@orb/kit"] as const;
const PORTS_READ_FILES = ["packages/contracts/src/", "packages/kit/src/", "packages/server/src/primitives/"] as const;
const SCHEMA_MODULE = /^packages\/db\/src\/schema\/[^/]+\.ts$/u;

// The name `statement` re-exports `exposed` as, when it re-exports it.
const reexportedAs = (statement: ScannedStatement, exposed: string): string | undefined =>
  statement.kind === "export-star" ? exposed : statement.names.find(({ imported }) => imported === exposed)?.local;

// The modules that expose each name a source file exports: the file itself, then each re-export of it, to a fixed point.
function exposures(source: string, names: readonly string[], scanned: readonly ScannedStatement[]): ReadonlyMap<string, ReadonlyMap<string, string>> {
  const reexports = scanned.filter(({ kind, target }) => (kind === "export" || kind === "export-star") && target !== null);
  const by = new Map<string, Map<string, string>>(names.map((name) => [name, new Map([[source, name]])]));
  for (const modules of by.values()) {
    for (let grew = true; grew; ) {
      const found = reexports.flatMap((statement) => {
        const exposed = modules.get(statement.target ?? "");
        const as = exposed === undefined || modules.has(statement.file) ? undefined : reexportedAs(statement, exposed);
        return as === undefined ? [] : [[statement.file, as] as const];
      });
      for (const [file, as] of found) {
        modules.set(file, as);
      }
      grew = found.length > 0;
    }
  }
  return by;
}

interface GroupPlan {
  readonly refusals: readonly { readonly outcome: JoinRefusal; readonly detail: string }[];
  readonly importLines: readonly ImportLine[];
  /** The lines the source imports its read-back names with. */
  readonly readBackLines: readonly ImportLine[];
  readonly drops: readonly (DropOrder & { readonly file: string })[];
  readonly importers: readonly { readonly file: string; readonly specifier: string; readonly name: string; readonly to: string }[];
  readonly keyed: readonly { readonly file: string; readonly order: KeyOrder }[];
  readonly doorExports: readonly (DoorExport & { readonly typeOnly: boolean })[];
  readonly suites: readonly { readonly file: string; readonly to: string }[];
  /** Per source file in this run, the import locals its own departure drops: such an import needs no repoint. */
  readonly dropping: ReadonlyMap<string, ReadonlySet<string>>;
  /** Where each name leaving in this run goes, by `<source file>:<name>`. */
  readonly movedTo: ReadonlyMap<string, { readonly to: string; readonly name: string }>;
}

const domainOf = (path: string): string | null => domainFolderOf(path);

// The refusal a needed import's target earns from the destination, or null.
function edgeRefusal(to: string, target: string): { readonly outcome: JoinRefusal; readonly detail: string } | null {
  const ports = PORTS.exec(target)?.groups?.["domain"];
  const destination = domainRankOf(to);
  if (ports !== undefined && destination !== null) {
    const provider = domainRankOf(`packages/server/src/domain/${ports}/index.ts`);
    // a domain uses its own ports file and a lower domain's, as the domain-tier rules in .dependency-cruiser.ts allow
    if (provider !== null && provider.folder !== destination.folder && !ranksBelow(provider, destination)) {
      return {
        outcome: "upward-edge",
        detail: `${to} (${destination.tier}) would use ${target} (${provider.tier}), which DOMAIN_TIERS does not rank below it`,
      };
    }
  }
  const lands = placementOf(to);
  const reads = placementOf(target);
  if (lands !== null && reads !== null && tierRank(reads) > tierRank(lands)) {
    return { outcome: "upward-edge", detail: `${to} would import ${target}, which sits in a higher package or server tier` };
  }
  const from = domainOf(to);
  const into = domainOf(target);
  return from !== null && into !== null && from !== into
    ? { outcome: "cross-domain-import", detail: `${to} would import ${target}, another domain's internals` }
    : null;
}

// The file a written specifier names from `importer`: a module this run creates resolves by its path alone. Null for a
// package specifier no file of the tree answers.
const writtenTarget = (importer: string, specifier: string): string | null =>
  resolveModule(importer, specifier) ?? (specifier.startsWith(".") || specifier.startsWith("#") ? planTarget(importer, specifier) : null);

// The DOMAIN_TIERS rank of the domain a ports file serves, or null for any other file or an unplaced domain.
function portsRank(file: string): DomainRank | null {
  const domain = PORTS_DOMAIN.exec(file)?.groups?.["domain"];
  return domain === undefined ? null : domainRankOf(`packages/server/src/domain/${domain}/index.ts`);
}

// Whether `target` is a ports file of a strictly lower rank than ports file `importer`.
function portsBelow(target: string, importer: string): boolean {
  const [below, above] = [portsRank(target), portsRank(importer)];
  return below !== null && above !== null && ranksBelow(below, above);
}

// The refusal an import written into a server ports file earns under D367, or null for any other importer.
function portsImportRefusal(
  importer: string,
  line: Pick<ImportLine, "specifier" | "imported" | "typeOnly">,
  target: string | null,
): { readonly outcome: JoinRefusal; readonly detail: string } | null {
  if (!PORTS_FILE.test(importer)) {
    return null;
  }
  const lawful =
    target === null
      ? PORTS_READ_PACKAGES.some((pkg) => line.specifier === pkg || line.specifier.startsWith(`${pkg}/`))
      : PORTS_READ_FILES.some((dir) => target.startsWith(dir)) || portsBelow(target, importer);
  if (lawful && line.typeOnly) {
    return null;
  }
  const what = lawful ? `the value ${line.imported}` : line.imported;
  return { outcome: "ports-import", detail: `${importer} would import ${what} from ${target ?? line.specifier}; ${PORTS_IMPORT_RULE}` };
}

// Where a needed import points from the destination: the moved name's new home, the declaring file of a name reached
// through a door of the destination's own package or one the destination only forwards with `export … from`, else the
// file the specifier names. Null target: the name is already bound in the destination.
function neededTarget(
  group: SurveyedGroup,
  needed: NeededImport,
  movedTo: MutablePlan["movedTo"],
): { readonly from: string | null; readonly target: string | null; readonly imported: string; readonly followed: boolean } | null {
  const from = resolveModule(group.file, needed.specifier);
  const moved = from === null ? undefined : movedTo.get(`${from}:${needed.imported}`);
  if (moved !== undefined) {
    return moved.to === group.to ? null : { from, target: moved.to, imported: moved.name, followed: false };
  }
  if (from === null) {
    return { from, target: null, imported: needed.imported, followed: false };
  }
  const declared = declaringFile(from, needed.imported);
  // a name whose re-exports end at the destination's own declaration under the same local name is already bound there
  if (declared?.file === group.to && declared.name === needed.local) {
    return null;
  }
  const forwarded = from === group.to && !bindsName(group.to, needed.imported);
  if (declared !== null && (forwarded || namesOwnPackage(group.to, needed.specifier))) {
    return { from, target: declared.file, imported: declared.name, followed: true };
  }
  return from === group.to ? null : { from, target: from, imported: needed.imported, followed: false };
}

// One import the moved text needs, spelled from the destination; null when it lands beside it or cannot be spelled. A
// name that leaves in this run is imported from where it lands, under its own name, whichever module exposed it.
function neededLine(
  group: SurveyedGroup,
  needed: NeededImport,
  plan: Pick<MutablePlan, "refusals" | "movedTo">,
  spell: (target: string, name: string, typeOnly: boolean) => string | null,
): ImportLine | null {
  const resolved = neededTarget(group, needed, plan.movedTo);
  if (resolved === null) {
    return null;
  }
  const { from, target, imported, followed } = resolved;
  const edge = target === null ? null : edgeRefusal(group.to, target);
  if (edge !== null) {
    plan.refusals.push(edge);
  }
  // a package or alias specifier that still names the same file from the destination stays as written: respelling it
  // through a door would widen that door with a name it never offered. A door of the destination's own package is the
  // exception: a package imports its own files by its own policy, never through its doors
  const kept =
    target !== null &&
    target === from &&
    !followed &&
    !needed.specifier.startsWith(".") &&
    !namesOwnPackage(group.to, needed.specifier) &&
    resolveModule(group.to, needed.specifier) === target;
  const specifier = target === null || kept ? needed.specifier : spell(target, imported, needed.typeOnly);
  return specifier === null ? null : { ...needed, imported, specifier };
}

// The lines the destination imports the source's kept helpers with. A kept helper the source already exports may gain a
// door re-export. One it keeps private is imported only where no door must gain it: a door export would publish what
// the source kept private. Each is an import of the source, so it takes the edge checks a needed import does.
function keptLines(group: SurveyedGroup, plan: Pick<MutablePlan, "refusals" | "doorExports">): readonly ImportLine[] {
  const keptEdge = group.departure.kept.length === 0 ? null : edgeRefusal(group.to, group.file);
  if (keptEdge !== null) {
    plan.refusals.push(keptEdge);
    return [];
  }
  const lines: ImportLine[] = [];
  for (const { name, typeOnly, exported } of group.departure.kept) {
    try {
      const { specifier, reexport } = spellThroughDoor(group.to, group.file, name);
      if (reexport !== null && exported) {
        plan.doorExports.push({ ...reexport, typeOnly });
      }
      if (reexport === null || exported) {
        lines.push({ specifier, imported: name, local: name, typeOnly });
      } else {
        plan.refusals.push({
          outcome: "private-crossing",
          detail: `${group.to} would import ${name}, private to ${group.file}, through ${reexport.door}`,
        });
      }
    } catch (error) {
      plan.refusals.push({ outcome: "unspellable-import", detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return lines;
}

function neededLines(group: SurveyedGroup, plan: Pick<MutablePlan, "refusals" | "doorExports" | "movedTo">): readonly ImportLine[] {
  const lines: ImportLine[] = [];
  const spell = (target: string, name: string, typeOnly: boolean): string | null => {
    try {
      const { specifier, reexport } = spellThroughDoor(group.to, target, name);
      if (reexport !== null) {
        plan.doorExports.push({ ...reexport, typeOnly });
      }
      return specifier;
    } catch (error) {
      plan.refusals.push({ outcome: "unspellable-import", detail: error instanceof Error ? error.message : String(error) });
      return null;
    }
  };
  for (const needed of group.departure.imports) {
    const line = neededLine(group, needed, plan, spell);
    if (line !== null) {
      lines.push(line);
    }
  }
  lines.push(...keptLines(group, plan));
  return lines;
}

// The lines the source imports its read-back names with, or the refusal: an edge the source may not take, or a
// destination that already imports the source.
function readBackLines(group: SurveyedGroup, plan: Pick<MutablePlan, "refusals" | "doorExports" | "importLines">): readonly ImportLine[] {
  if (group.departure.readBack.length === 0) {
    return [];
  }
  const readers = group.departure.readBack.flatMap(({ readers: each }) => each).join(", ");
  const edge = edgeRefusal(group.file, group.to);
  const loops = plan.importLines.some(({ specifier }) => resolveModule(group.to, specifier) === group.file);
  if (edge !== null || loops) {
    const why = edge?.detail ?? `${group.to} would import ${group.file} back`;
    plan.refusals.push({ outcome: "kept-reader", detail: `${readers} stays and reads it, and ${why}` });
    return [];
  }
  const lines: ImportLine[] = [];
  for (const { name, typeOnly } of group.departure.readBack) {
    try {
      const { specifier, reexport } = spellThroughDoor(group.file, group.to, name);
      if (reexport !== null) {
        plan.doorExports.push({ ...reexport, typeOnly });
      }
      lines.push({ specifier, imported: name, local: name, typeOnly });
    } catch (error) {
      plan.refusals.push({ outcome: "unspellable-import", detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return lines;
}

// What one statement that names an exposed module does with a moved name: keys, a drop, an importer or a refusal.
function statementPlan(
  group: SurveyedGroup,
  statement: ScannedStatement,
  exposed: { readonly name: string; readonly as: string; readonly sources: readonly string[] },
  plan: MutablePlan,
): void {
  const named = statement.names.filter(({ imported }) => imported === exposed.as);
  if (named.length === 0) {
    return;
  }
  const row = group.departure.rows.find((each) => each.row.endsWith(`:${exposed.name}`))?.row ?? exposed.name;
  for (const each of named) {
    plan.keyed.push({ file: statement.file, order: { row, local: statement.kind === "import" ? each.local : each.imported, declares: false } });
  }
  if (statement.kind === "dynamic") {
    plan.refusals.push({ outcome: "dynamic-importer", detail: `${statement.file} imports ${exposed.name} with import(), which no import rewrite reaches` });
  } else if (statement.kind === "export" || statement.file === group.to) {
    plan.drops.push({ file: statement.file, name: exposed.as, sources: exposed.sources, from: statement.kind === "export" ? "export" : "import" });
  } else if (!named.every(({ local }) => plan.dropping.get(statement.file)?.has(local) === true)) {
    plan.importers.push(...importerPlan(group, statement, exposed.as, plan));
  }
}

type MutablePlan = { -readonly [K in keyof GroupPlan]: GroupPlan[K] extends readonly (infer T)[] ? T[] : GroupPlan[K] };

// What D367 and Core-0 §3 refuse in a move into or out of a ports file: a value it would hold, an import it would write.
function portsRefusals(group: SurveyedGroup, plan: Pick<GroupPlan, "importLines" | "readBackLines">): GroupPlan["refusals"] {
  const value =
    PORTS_FILE.test(group.to) && group.departure.values.length > 0
      ? [{ outcome: "ports-value" as const, detail: `${group.to} would hold the value ${group.departure.values.join(", ")}; ${PORTS_HOLD_RULE}` }]
      : [];
  const imports = (
    [
      [group.to, plan.importLines],
      [group.file, plan.readBackLines],
    ] as const
  ).flatMap(([importer, lines]) => lines.flatMap((line) => portsImportRefusal(importer, line, writtenTarget(importer, line.specifier)) ?? []));
  return [...value, ...imports];
}

function planGroup(group: SurveyedGroup, scanned: readonly ScannedStatement[], run: Pick<GroupPlan, "dropping" | "movedTo">): GroupPlan {
  const refusals: MutablePlan["refusals"] = [];
  const doorExports: MutablePlan["doorExports"] = [];
  const importLines = [...neededLines(group, { refusals, doorExports, movedTo: run.movedTo })];
  const plan: MutablePlan = {
    refusals,
    importLines,
    readBackLines: [...readBackLines(group, { refusals, doorExports, importLines })],
    doorExports,
    suites: [],
    ...run,
    drops: [],
    importers: [],
    keyed: group.departure.exported.map((name) => ({
      file: group.file,
      order: { row: group.departure.rows.find((each) => each.row.endsWith(`:${name}`))?.row ?? name, local: name, declares: true },
    })),
  };
  refusals.push(...portsRefusals(group, plan));
  for (const [name, modules] of exposures(group.file, group.departure.exported, scanned)) {
    const sources = [...modules.keys()];
    for (const statement of scanned) {
      const as = statement.target === null ? undefined : modules.get(statement.target);
      if (as !== undefined) {
        statementPlan(group, statement, { name, as, sources }, plan);
      }
    }
  }
  return plan;
}

const TESTS = "tests/";
const TESTKIT = "tests/support/";
const PACKAGE_SOURCE = /^packages\/(?<pkg>[^/]+)\/src\/(?<rest>.+)$/u;

// The mirror of a production path in the test tree: `packages/<pkg>/src/<dir>/` is tested under `tests/<pkg>/<dir>/`.
const mirrorDir = (path: string): string | null => {
  const found = PACKAGE_SOURCE.exec(path)?.groups;
  return found?.["pkg"] === undefined || found["rest"] === undefined
    ? null
    : `${TESTS}${found["pkg"]}/${found["rest"].slice(0, found["rest"].lastIndexOf("/") + 1)}`;
};

// A suite under the source package's mirror travels with the code it tests, to the destination's mirror directory. A
// suite elsewhere tests something else that reads the moved code, and stays; so does one whose `@subject` names a file
// other than the source: it tests that file, which stays, and only its import of the moved name is repointed.
function suiteFor(group: SurveyedGroup, test: string, suites: MutablePlan["suites"]): void {
  const sourceMirror = mirrorDir(group.file);
  const destinationMirror = mirrorDir(group.to);
  const pkg = PACKAGE_SOURCE.exec(group.file)?.groups?.["pkg"];
  if (sourceMirror === null || destinationMirror === null || pkg === undefined || !test.startsWith(`${TESTS}${pkg}/`)) {
    return;
  }
  const subjects = suiteSubjects(test);
  if (subjects.length > 0 && !subjects.includes(group.file)) {
    return;
  }
  suites.push({ file: test, to: `${destinationMirror}${test.slice(test.lastIndexOf("/") + 1)}` });
}

const DOMAIN_RANK = tierRank({ pkg: "server", tier: "domain", domain: null });

// A server importer outside every domain whose tier sits at or below the domain tier, which no domain door serves.
function belowDomain(importer: string): string | null {
  const placement = placementOf(importer);
  return placement !== null && placement.tier !== null && placement.tier !== "domain" && tierRank(placement) <= DOMAIN_RANK ? placement.tier : null;
}

function importerPlan(
  group: SurveyedGroup,
  statement: ScannedStatement,
  name: string,
  { refusals, suites, doorExports }: Pick<MutablePlan, "refusals" | "suites" | "doorExports">,
): GroupPlan["importers"] {
  const from = domainOf(statement.file);
  const into = domainOf(group.to);
  if (from !== null && into !== null && from !== into) {
    refusals.push({ outcome: "cross-domain-importer", detail: `${statement.file} would import ${group.to}, another domain's internals` });
    return [];
  }
  const below = into === null ? null : belowDomain(statement.file);
  if (below !== null) {
    refusals.push({
      outcome: "upward-edge",
      detail: `${statement.file} (${below}) would import ${group.to}, which only a tier above the domain may reach through its door`,
    });
    return [];
  }
  const typeOnly = statement.names.every((each) => each.imported !== name || each.typeOnly);
  const edge =
    edgeRefusal(statement.file, group.to) ?? portsImportRefusal(statement.file, { specifier: statement.specifier, imported: name, typeOnly }, group.to);
  if (edge !== null) {
    refusals.push(edge);
    return [];
  }
  try {
    // The testkit is a package of its own with no imports map: it reads another package only through a door that
    // already serves the name, and no door gains one for it (Spine-Testing §2).
    if (statement.file.startsWith(TESTKIT)) {
      const { specifier, reexport } = spellThroughDoor(statement.file, group.to, name);
      if (reexport !== null) {
        throw new Error(`no door of packages/${packageOf(group.to) ?? ""} forwards ${name} from ${group.to}, and no door gains a name for the testkit`);
      }
      return [{ file: statement.file, specifier: statement.specifier, name, to: specifier }];
    }
    if (statement.file.startsWith(TESTS)) {
      suiteFor(group, statement.file, suites);
      return [{ file: statement.file, specifier: statement.specifier, name, to: spellForTest(statement.file, group.to) }];
    }
    // the destination's door gains the moved name, whether the importer reaches it from inside the package or across it,
    // and whether the move creates the destination module or joins an existing one
    const { specifier, reexport } = spellThroughDoor(statement.file, group.to, name);
    if (reexport !== null) {
      doorExports.push({ ...reexport, typeOnly });
    }
    return [{ file: statement.file, specifier: statement.specifier, name, to: specifier }];
  } catch (error) {
    refusals.push({ outcome: "importer-needs-door", detail: `${statement.file}: ${error instanceof Error ? error.message : String(error)}` });
    return [];
  }
}

// A needed import of a file that the move repoints at the destination closes a loop: the two would import each other.
function cycles(group: SurveyedGroup, plan: GroupPlan): readonly { readonly outcome: JoinRefusal; readonly detail: string }[] {
  const importers = new Set(plan.importers.map(({ file }) => file));
  return group.departure.imports
    .map((needed: NeededImport) => resolveModule(group.file, needed.specifier))
    .filter((target): target is string => target !== null && importers.has(target))
    .map((target) => ({ outcome: "cycle" as const, detail: `${group.to} would import ${target}, which the move points at ${group.to}` }));
}

/** Each destination's declared top-level names, read by the caller, for the name check. */
export type DeclaredAt = (path: string) => ReadonlySet<string> | null;

// Every refusal a group earns past its survey: the plan's own, an import loop, and a name the destination already binds.
function groupRefusals(group: SurveyedGroup, plan: GroupPlan, declaredAt: DeclaredAt): readonly { readonly outcome: JoinRefusal; readonly detail: string }[] {
  const declared = declaredAt(group.to);
  // a moving name, or a name an arriving import binds, that the destination already declares would be bound twice
  const arriving = new Set([...group.departure.names, ...plan.importLines.map(({ local }) => local)]);
  const taken = [...(declared ?? [])].filter((name) => arriving.has(name));
  const founds = declared === null && SCHEMA_MODULE.test(group.to);
  return [
    ...plan.refusals,
    ...cycles(group, plan),
    ...(taken.length > 0 ? [{ outcome: "name-taken" as const, detail: `${group.to} already declares ${taken.join(", ")}` }] : []),
    ...(founds
      ? [
          {
            outcome: "new-schema-module" as const,
            detail: `${group.to} would be a new schema module, which the schema barrel and its producer-domain rule do not list`,
          },
        ]
      : []),
  ];
}

interface Building {
  readonly orders: Record<
    string,
    {
      departs: string[];
      arrives: { text: string; imports: ImportLine[]; headers: string[]; names: string[] } | null;
      imports: ImportLine[];
      drops: FileOrders["drops"][number][];
      reexports: FileOrders["reexports"][number][];
    }
  >;
  readonly moves: Map<string, { from: string; to: string; names: Record<string, string>; files: string[] }>;
  readonly keys: Record<string, KeyOrder[]>;
  readonly suites: Record<string, string>;
}

// A group that passed every check, written into the orders, the importer moves and the keys.
function addGroup(group: SurveyedGroup, plan: GroupPlan, building: Building): void {
  const orderOf = (file: string): Building["orders"][string] => {
    building.orders[file] ??= { departs: [], arrives: null, imports: [], drops: [], reexports: [] };
    return building.orders[file];
  };
  orderOf(group.file).departs.push(group.to);
  orderOf(group.file).imports.push(...plan.readBackLines);
  const arriving = orderOf(group.to);
  arriving.arrives = {
    text: [arriving.arrives?.text ?? "", group.departure.text].filter((text) => text !== "").join("\n\n"),
    imports: [...(arriving.arrives?.imports ?? []), ...plan.importLines],
    headers: [...(arriving.arrives?.headers ?? []), ...(group.departure.header === "" ? [] : [group.departure.header])],
    names: [...(arriving.arrives?.names ?? []), ...group.departure.names],
  };
  for (const { file, ...drop } of plan.drops) {
    orderOf(file).drops.push(drop);
  }
  for (const { file, specifier, name, to } of plan.importers) {
    // one specifier names different files from different importers (a sibling file of one name in each directory), and
    // so does one spelling, so a move is keyed by the file its names leave and the file they land in too: else one
    // importer's names would follow another's, and a staying name of the same spelling would be repointed with them
    const key = `${group.file}\n${specifier}\n${group.to}\n${to}`;
    const move = building.moves.get(key) ?? { from: specifier, to, names: {}, files: [] };
    move.names[name] = name;
    move.files.push(file);
    building.moves.set(key, move);
  }
  for (const { file, order } of plan.keyed) {
    building.keys[file] = [...(building.keys[file] ?? []), order];
  }
  for (const { door, name, from, typeOnly } of plan.doorExports) {
    const reexports = orderOf(door).reexports;
    if (!reexports.some((each) => each.name === name)) {
      reexports.push({ name, from, typeOnly });
    }
  }
  for (const { file, to } of plan.suites) {
    building.suites[file] = to;
  }
}

/** The groups joined with the scan: every row's outcome, and every file's orders for the groups no check refused. */
export function joinGroups(groups: readonly SurveyedGroup[], scanned: readonly ScannedStatement[], declaredAt: DeclaredAt): Joined {
  const outcomes: RowOutcome[] = [];
  const building: Building = { orders: {}, moves: new Map(), keys: {}, suites: {} };
  const dropping = new Map<string, Set<string>>();
  // each module that exposes a leaving name, the source and every re-export of it, maps it to where it lands
  const movedTo = new Map(
    groups.flatMap(({ file, to, departure }) =>
      [...exposures(file, departure.names, scanned)].flatMap(([name, modules]) =>
        [...modules].map(([module, as]) => [`${module}:${as}`, { to, name }] as const),
      ),
    ),
  );
  for (const { file, departure } of groups) {
    dropping.set(file, new Set([...(dropping.get(file) ?? []), ...departure.droppedImports]));
  }
  for (const group of groups) {
    if (group.departure.rows.some(({ refusal }) => refusal !== null)) {
      outcomes.push(...group.departure.rows.map(({ row, refusal, detail }) => ({ row, outcome: refusal ?? "split-helper", detail })));
      continue;
    }
    const plan = planGroup(group, scanned, { dropping, movedTo });
    const refusals = groupRefusals(group, plan, declaredAt);
    const [first] = refusals;
    if (first === undefined) {
      addGroup(group, plan, building);
    }
    outcomes.push(
      ...group.departure.rows.map(({ row }) => ({
        row,
        outcome: first?.outcome ?? ("moved" as const),
        detail: refusals.map(({ detail }) => detail).join("; "),
      })),
    );
  }
  const creates = Object.fromEntries(
    Object.entries(building.orders).flatMap(([file, { arrives }]) =>
      arrives === null || declaredAt(file) !== null
        ? []
        : [[file, `${[...arrives.headers, renderImports(arrives.imports), arrives.text].filter((text) => text !== "").join("\n\n")}\n`] as const],
    ),
  );
  return {
    outcomes,
    orders: Object.fromEntries(Object.entries(building.orders).filter(([file]) => creates[file] === undefined)),
    creates,
    importMoves: [...building.moves.values()].map((move) => ({ ...move, files: [...new Set(move.files)] })),
    keys: building.keys,
    suites: building.suites,
  };
}

// `{ a, b as c }`: a specifier that keeps its name or binds another.
const specifierText = ({ imported, local }: ImportLine): string => (imported === local ? local : `${imported} as ${local}`);

/** Import statements for `lines`, one per specifier and kind, each line once, a default and a namespace on their own. */
export function renderImports(lines: readonly ImportLine[]): string {
  const unique = [...new Map(lines.map((line) => [`${line.specifier}\n${line.imported}\n${line.local}\n${String(line.typeOnly)}`, line])).values()];
  const statements: string[] = [];
  for (const line of unique.filter(({ imported }) => imported === "default" || imported === "*")) {
    const type = line.typeOnly ? "type " : "";
    statements.push(
      line.imported === "*" ? `import ${type}* as ${line.local} from "${line.specifier}";` : `import ${type}${line.local} from "${line.specifier}";`,
    );
  }
  const named = Map.groupBy(
    unique.filter(({ imported }) => imported !== "default" && imported !== "*"),
    (line) => `${line.typeOnly ? "type " : ""}\n${line.specifier}`,
  );
  for (const [key, group] of named) {
    const [type = ""] = key.split("\n");
    statements.push(`import ${type}{ ${group.map(specifierText).join(", ")} } from "${group[0]?.specifier ?? ""}";`);
  }
  return statements.toSorted().join("\n");
}

/** The planned moves grouped by source file and destination, in plan order. */
export function groupsOf(moves: readonly Move[]): ReadonlyMap<string, ReadonlyMap<string, readonly Move[]>> {
  const byFile = new Map<string, Map<string, Move[]>>();
  for (const move of moves) {
    const byTo = byFile.get(move.path) ?? new Map<string, Move[]>();
    byTo.set(move.to, [...(byTo.get(move.to) ?? []), move]);
    byFile.set(move.path, byTo);
  }
  return byFile;
}
