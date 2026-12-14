// The file a leaving contracts declaration moves into, from its home and where its readers sit, or the options a ruling
// picks from when the law names no single file.
// - A one-domain row goes to the domain's substrate. A server area above the domain tier reaches it through the domain's
//   door; an area at or below it cannot. infra is the I/O adapter tier (Core-0 §3) and a contracts declaration does no
//   I/O, so such a row goes to server primitives, below every reader and lawful for a substrate to import, in the module
//   named after the one module its lowest readers share.
// - A client row goes to the one feature's `lib/` that reads it, else to the client `lib/` floor every tier may import
//   (`docs/law/client-architecture-lockdown.md` §3).
// - An inference row goes to the lowest area in `INFERENCE_TIERS` that reads it, which every higher reader may import.
// - A db row goes to the one module its readers sit in. In `schema/` it goes into the one schema file that reads it:
//   Tier-1-DB names each schema file for the domain that produces its rows, and the barrel lists each, so a move never
//   founds one. A server primitives row goes to the one primitives module its
//   readers share, or to a new primitives module named after its contracts area, whose door file it becomes. Readers in
//   several modules need a ruling between them.
// - A row only entity codecs of several domains read follows D376: the serde lib when no domain's vocabulary names it,
//   else the codec of the one domain that names it when that domain ranks below every reader, which reaches it through
//   that codec's door; a ruling otherwise.
// - A kit row goes through a kit module's door file, since every reader enters kit from another package: the one kit
//   module its text reads. With none or several, and for logic that reads contracts values but no contracts type, a
//   ruling picks, and {@link KIT_RULINGS} holds the module each ruling gave.
import { domainRankOf, ranksBelow } from "../../../floor/shared-facts/domain-tiers.ts";
import { INFERENCE_TIERS } from "../../../floor/shared-facts/inference-tiers.ts";
import { placementOf, tierRank } from "../../../floor/shared-facts/placement.ts";

/** The home a function takes under the five-home rule; `package` is the one consumer package, `unread` has none. */
export const FUNCTION_HOMES = ["contracts", "kit", "primitives", "owner-injected", "package", "needs-ruling", "unread"] as const;
export type FunctionHome = (typeof FUNCTION_HOMES)[number];

/** A home under the five-home rule and the one package or domain it names. */
export interface Home {
  readonly home: FunctionHome;
  readonly target: readonly string[];
}

/** A settled home and the production files outside contracts that read it, through any leaving caller. */
export interface Placed extends Home {
  readonly files: readonly string[];
  /** The server area below the domain door a one-domain row lands in ({@link belowDoor}), which is where it reads what
   *  it calls from; absent when it lands where its home names. */
  readonly lands?: string;
}

/** Who reads a declaration once its contracts callers settle. */
export interface Consumers {
  readonly packages: readonly string[];
  readonly domains: readonly string[];
  readonly areas: readonly string[];
  readonly keptBy: readonly string[];
  /** The production files outside contracts that read it. */
  readonly files: readonly string[];
}

const SERVER_ROOT = "packages/server/src/";
const DOMAIN_ROOT = `${SERVER_ROOT}domain/`;
// Pure feature-local logic sits in a domain's `substrate/` (Core-0 §5), the home a one-domain function is planned into.
const DOMAIN_LOGIC = "substrate";
const CLIENT_ROOT = "packages/client/src/";
const CLIENT_FEATURE = /^packages\/client\/src\/features\/([^/]+)\//u;
const CLIENT_LIB = "lib";
const INFERENCE_ROOT = "packages/inference/src/";
const DB_ROOT = "packages/db/src/";
const SCHEMA_ROOT = `${DB_ROOT}schema/`;
const KIT_ROOT = "packages/kit/src/";
const DOOR_FILE = "index.ts";
const CONTRACTS_AREA = /^packages\/contracts\/src\/([^/]+)\//u;
const SERVER_PACKAGE = "server";
const PRIMITIVES_AREA = "primitives";
const SERDE_LIB = "serde/lib/";
const CODEC = "codec";
const CODEC_READER = /^packages\/server\/src\/domain\/([^/]+)\/codec\//u;
/** The option that keeps a declaration where it is. */
export const STAY_IN_CONTRACTS = "stay in contracts";
/** The option that founds a kit module for an engine, its name the engine's job. */
export const NEW_KIT_MODULE = "a new kit module named for its job";

/**
 * The kit module owner rulings gave kit engines whose text reads no one kit module (coordinator rulings, 5176). A new
 * module needs its `packages/kit` exports entry before the mover can spell an importer through it.
 */
export const KIT_RULINGS: ReadonlyMap<string, string> = new Map([
  // a speaker's display label is the speaker-label module's job
  ["packages/contracts/src/inference/capability/reads.ts:inlineSpeaker", "speaker-label"],
  ["packages/contracts/src/settings/appearance.ts:mintBackgroundEntryId", "ids"],
  // the folder every path of an archive shares: no kit module reads archive paths yet
  ["packages/contracts/src/import/index.ts:commonWrapper", "archive-paths"],
]);

/** Where a leaving declaration goes: one file, or the options a ruling picks from, or neither when it is not planned. */
export interface Destination {
  readonly to: string | null;
  readonly options: readonly string[];
}

/** What the rules read beyond the row: the server domains, the production files of the program, the row's form and the
 *  domains its vocabulary names. */
export interface DestinationFacts {
  readonly row: string;
  readonly domainNames: ReadonlySet<string>;
  readonly productionFiles: ReadonlySet<string>;
  readonly form: { readonly kit: readonly string[] };
  readonly vocabulary: readonly string[];
}

const UNPLANNED: Destination = { to: null, options: [] };
const planned = (to: string): Destination => ({ to, options: [] });
const ruling = (options: readonly string[]): Destination => ({ to: null, options });

const DOMAIN_RANK = tierRank({ pkg: SERVER_PACKAGE, tier: "domain", domain: null });
const areaRank = (area: string): number => {
  const placement = placementOf(`${SERVER_ROOT}${area}/`);
  return placement === null ? DOMAIN_RANK : tierRank(placement);
};

/** The lowest server area that reads it from at or below the domain tier, which no domain door can serve. */
export const belowDoor = ({ areas }: Pick<Consumers, "areas">): string | undefined =>
  areas.filter((area) => areaRank(area) <= DOMAIN_RANK).toSorted((a, b) => areaRank(a) - areaRank(b))[0];

const areaOf = (file: string): string => CONTRACTS_AREA.exec(file)?.[1] ?? "";

// The file name a moved declaration takes: its contracts file's, or its area's when that file is a door.
const fileBase = (file: string): string => {
  const base = file.slice(file.lastIndexOf("/") + 1);
  return base === DOOR_FILE ? `${areaOf(file)}.ts` : base;
};

// The modules directly under `root` that the files sit in; a file directly under `root` is no module.
const modulesUnder = (root: string, files: readonly string[]): readonly string[] =>
  [
    ...new Set(files.flatMap((file) => (file.startsWith(root) && file.slice(root.length).includes("/") ? [file.slice(root.length).split("/")[0] ?? ""] : []))),
  ].toSorted();

// The module a file under `root` sits in: the shallowest directory holding a door, since a grouping directory has none
// and each directory under it is a module; its first directory when none holds one.
function moduleOf(root: string, file: string, held: ReadonlySet<string>): string | null {
  const dirs = file.slice(root.length).split("/").slice(0, -1);
  for (let depth = 1; depth <= dirs.length; depth += 1) {
    const dir = dirs.slice(0, depth).join("/");
    if (held.has(`${root}${dir}/${DOOR_FILE}`)) {
      return dir;
    }
  }
  return dirs[0] ?? null;
}

interface ModuleAsk {
  readonly files: readonly string[];
  readonly held: ReadonlySet<string>;
  /** Where the module lands, when not under `root` itself. */
  readonly into?: string;
  /** Whether readers in no module of `root` found a new module named after the contracts area. */
  readonly founds?: boolean;
}

// The domains whose entity codecs read a row, when every reader is a codec of two or more domains; null otherwise.
function codecReaders(files: readonly string[]): readonly string[] | null {
  const domains = files.map((file) => CODEC_READER.exec(file)?.[1]);
  const named = [...new Set(domains.flatMap((domain) => domain ?? []))];
  return domains.every((domain) => domain !== undefined) && named.length > 1 ? named.toSorted() : null;
}

// D376: what several codecs read goes to the serde lib when no domain's vocabulary names it, and to the codec of the one
// domain that names it when every reader ranks above that domain, so each uses it through the codec door.
function sharedCodec(file: string, vocabulary: readonly string[], readers: readonly string[]): Destination {
  const [owner] = vocabulary;
  if (owner === undefined) {
    return planned(`${SERVER_ROOT}${PRIMITIVES_AREA}/${SERDE_LIB}${fileBase(file)}`);
  }
  const codecs = vocabulary.map((domain) => `${DOMAIN_ROOT}${domain}/${CODEC}/${fileBase(file)}`);
  const ownerRank = domainRankOf(`${DOMAIN_ROOT}${owner}/${CODEC}/${DOOR_FILE}`);
  const downward = readers.every((reader) => {
    const readerRank = domainRankOf(`${DOMAIN_ROOT}${reader}/${CODEC}/${DOOR_FILE}`);
    return reader === owner || (ownerRank !== null && readerRank !== null && ranksBelow(ownerRank, readerRank));
  });
  const [home] = codecs;
  return home !== undefined && codecs.length === 1 && downward ? planned(home) : ruling(codecs);
}

// The one module under `root` the readers sit in, as the same-named module under `into`; a new module when asked and
// no reader sits in one; a ruling otherwise.
function oneModule(root: string, file: string, { files, held, into = root, founds = false }: ModuleAsk): Destination {
  const modules = [...new Set(files.flatMap((each) => (each.startsWith(root) ? (moduleOf(root, each, held) ?? []) : [])))].toSorted();
  const [only] = modules;
  if (modules.length === 1 && only !== undefined) {
    return planned(`${into}${only}/${fileBase(file)}`);
  }
  if (modules.length === 0) {
    return founds ? planned(`${into}${areaOf(file)}/${DOOR_FILE}`) : ruling([`${into}${areaOf(file)}/${fileBase(file)}`, STAY_IN_CONTRACTS]);
  }
  return ruling(modules.map((each) => `${into}${each}/${fileBase(file)}`));
}

function clientDestination(file: string, files: readonly string[]): Destination {
  const features = new Set(files.map((each) => CLIENT_FEATURE.exec(each)?.[1] ?? null));
  const [only] = features;
  return planned(
    features.size === 1 && only !== null && only !== undefined
      ? `${CLIENT_ROOT}features/${only}/${CLIENT_LIB}/${fileBase(file)}`
      : `${CLIENT_ROOT}${CLIENT_LIB}/${fileBase(file)}`,
  );
}

function inferenceDestination(file: string, files: readonly string[]): Destination {
  const order: readonly string[] = INFERENCE_TIERS.map(({ area }) => area);
  const lowest = modulesUnder(INFERENCE_ROOT, files)
    .filter((area) => order.includes(area))
    .toSorted((a, b) => order.indexOf(b) - order.indexOf(a))[0];
  return lowest === undefined ? ruling([STAY_IN_CONTRACTS]) : planned(`${INFERENCE_ROOT}${lowest}/${fileBase(file)}`);
}

function kitDestination({ row, productionFiles, form }: DestinationFacts): Destination {
  const ruled = KIT_RULINGS.get(row);
  if (ruled !== undefined) {
    return planned(`${KIT_ROOT}${ruled}/${DOOR_FILE}`);
  }
  const doors = form.kit.map((module) => `${KIT_ROOT}${module}/${DOOR_FILE}`).filter((door) => productionFiles.has(door));
  const [only] = doors;
  return doors.length === 1 && only !== undefined ? planned(only) : ruling([...doors, NEW_KIT_MODULE]);
}

function packageDestination(file: string, { target, files }: Placed, consumers: Consumers, facts: DestinationFacts): Destination {
  const [one] = target;
  if (one === undefined) {
    return UNPLANNED;
  }
  if (facts.domainNames.has(one)) {
    const below = belowDoor(consumers);
    return below === undefined
      ? planned(`${DOMAIN_ROOT}${one}/${DOMAIN_LOGIC}/${file.slice(file.lastIndexOf("/") + 1)}`)
      : oneModule(`${SERVER_ROOT}${below}/`, file, {
          files,
          held: facts.productionFiles,
          into: `${SERVER_ROOT}${PRIMITIVES_AREA}/`,
          founds: true,
        });
  }
  switch (one) {
    case "client":
      return clientDestination(file, files);
    case "inference":
      return inferenceDestination(file, files);
    case "db":
      return dbDestination(file, files, facts);
    default:
      return UNPLANNED;
  }
}

// The schema file a row its readers in `schema/` take: the one that reads it, else a ruling between them.
function dbDestination(file: string, files: readonly string[], facts: DestinationFacts): Destination {
  const schemaFiles = [...new Set(files.filter((each) => each.startsWith(SCHEMA_ROOT)))].toSorted();
  const [only] = schemaFiles;
  if (schemaFiles.length === 0) {
    return oneModule(DB_ROOT, file, { files, held: facts.productionFiles });
  }
  return schemaFiles.length === 1 && only !== undefined && modulesUnder(DB_ROOT, files).length === 1 ? planned(only) : ruling(schemaFiles);
}

/** The destination of a leaving declaration under its settled home. */
export function destinationOf(file: string, placed: Placed, consumers: Consumers, facts: DestinationFacts): Destination {
  switch (placed.home) {
    case "package":
      return packageDestination(file, placed, consumers, facts);
    case "primitives": {
      const codecs = codecReaders(placed.files);
      if (codecs !== null) {
        return sharedCodec(file, [], codecs);
      }
      return oneModule(`${SERVER_ROOT}${PRIMITIVES_AREA}/`, file, {
        files: placed.files,
        held: facts.productionFiles,
        founds: true,
      });
    }
    case "owner-injected": {
      const codecs = codecReaders(placed.files);
      return codecs === null ? UNPLANNED : sharedCodec(file, facts.vocabulary, codecs);
    }
    case "kit":
      return kitDestination(facts);
    case "needs-ruling":
    case "contracts":
    case "unread":
      return UNPLANNED;
  }
}
