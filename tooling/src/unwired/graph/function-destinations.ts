// The file a leaving contracts declaration moves into, from its home and where its readers sit, or the options a ruling
// picks from when the law names no single file.
// - A one-domain row goes to the domain's substrate. A server area above the domain tier reaches it through the domain's
//   door; an area at or below it cannot. infra is the I/O adapter tier (Core-0 §3) and a contracts declaration does no
//   I/O, so such a row goes to server primitives, below every reader and lawful for a substrate to import, in the module
//   named after the one module its lowest readers share.
// - A client row goes to the one feature's `lib/` that reads it, else to the client `lib/` floor every tier may import
//   (`docs/law/client-architecture-lockdown.md` §3).
// - An inference row goes to the lowest area in `INFERENCE_TIERS` that reads it, which every higher reader may import;
//   `contract/` is the type home, so logic it alone would hold needs a ruling.
// - A db row, and a server primitives, foundation or infra row, goes to the one module its readers sit in; readers in
//   several modules need a ruling between them.
// - A kit row goes to the kit module named after its contracts area, through that module's door file, since every
//   reader enters kit from another package; with no such module it needs a ruling.
import { INFERENCE_TIERS } from "../../floor/shared-facts/inference-tiers.ts";
import { placementOf, tierRank } from "../../floor/shared-facts/placement.ts";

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
const INFERENCE_TYPE_HOME = "contract";
const INFERENCE_FLOOR = "plan";
const DB_ROOT = "packages/db/src/";
const KIT_ROOT = "packages/kit/src/";
const DOOR_FILE = "index.ts";
const CONTRACTS_AREA = /^packages\/contracts\/src\/([^/]+)\//u;
const SERVER_PACKAGE = "server";
const PRIMITIVES_AREA = "primitives";
/** The option that keeps a declaration where it is. */
export const STAY_IN_CONTRACTS = "stay in contracts";

/** Where a leaving declaration goes: one file, or the options a ruling picks from, or neither when it is not planned. */
export interface Destination {
  readonly to: string | null;
  readonly options: readonly string[];
}

/** What the rules read beyond the row: the server domains and the production files of the program. */
export interface DestinationFacts {
  readonly domainNames: ReadonlySet<string>;
  readonly productionFiles: ReadonlySet<string>;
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

// The one module under `root` the readers sit in, as the same-named module under `into`; a ruling otherwise.
function oneModule(root: string, files: readonly string[], file: string, into = root): Destination {
  const modules = modulesUnder(root, files);
  const [only] = modules;
  if (modules.length === 1 && only !== undefined) {
    return planned(`${into}${only}/${fileBase(file)}`);
  }
  return ruling(
    modules.length === 0 ? [`${into}${areaOf(file)}/${fileBase(file)}`, STAY_IN_CONTRACTS] : modules.map((each) => `${into}${each}/${fileBase(file)}`),
  );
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
  if (lowest === undefined) {
    return ruling([`${INFERENCE_ROOT}${INFERENCE_FLOOR}/${fileBase(file)}`, STAY_IN_CONTRACTS]);
  }
  return lowest === INFERENCE_TYPE_HOME
    ? ruling([`${INFERENCE_ROOT}${INFERENCE_FLOOR}/${fileBase(file)}`, STAY_IN_CONTRACTS])
    : planned(`${INFERENCE_ROOT}${lowest}/${fileBase(file)}`);
}

function kitDestination(file: string, { productionFiles }: DestinationFacts): Destination {
  const door = `${KIT_ROOT}${areaOf(file)}/${DOOR_FILE}`;
  return productionFiles.has(door) ? planned(door) : ruling([door, STAY_IN_CONTRACTS]);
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
      : oneModule(`${SERVER_ROOT}${below}/`, files, file, `${SERVER_ROOT}${PRIMITIVES_AREA}/`);
  }
  switch (one) {
    case "client":
      return clientDestination(file, files);
    case "inference":
      return inferenceDestination(file, files);
    case "db":
      return oneModule(DB_ROOT, files, file);
    default:
      return UNPLANNED;
  }
}

/** The destination of a leaving declaration under its settled home. */
export function destinationOf(file: string, placed: Placed, consumers: Consumers, facts: DestinationFacts): Destination {
  switch (placed.home) {
    case "package":
      return packageDestination(file, placed, consumers, facts);
    case "primitives":
      return oneModule(`${SERVER_ROOT}${PRIMITIVES_AREA}/`, placed.files, file);
    case "kit":
      return kitDestination(file, facts);
    case "contracts":
    case "needs-ruling":
    case "owner-injected":
    case "unread":
      return UNPLANNED;
  }
}
