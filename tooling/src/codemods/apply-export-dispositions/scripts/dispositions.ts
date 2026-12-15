// The reviewed table, the checker's site plan and their join: which rows apply, which are refused and why, and the edit
// orders each file gets. The transform and the workflow both read these shapes, so they live here once.
//
// - A row names a top-level declaration by its ledger row key, `<path>:<Name>`, with ` (type)` when a value of the
//   same name sits beside it. The `pnpm unwired review --json` entries carry that `key`; a knip export is
//   `<file>:<name>`. A row adds its `disposition`.
// - A delete keeps only the declaration's own sites and its export sites, which go with it. An unexport also keeps the
//   sites in its own file. Any other site the checker plans is a reader the review did not see.

import { publishingEntry } from "../../../floor/shared-facts/plugin-surface.ts";
import type { PlanReader } from "../../lib/plan.ts";
import {
  memberAt,
  optionalField,
  PlanError,
  planEntries,
  planField,
  planList,
  planNumber,
  planObject,
  planSites,
  planString,
  planStrings,
  planValue,
} from "../../lib/plan.ts";

export const DISPOSITIONS = ["delete", "unexport", "keep"] as const;
export type Disposition = (typeof DISPOSITIONS)[number];

/** Why a row stays as it is. */
export const REFUSALS = [
  "not-an-export-row",
  "published",
  "moved",
  "default-export",
  "not-exported",
  "shares-name",
  "shared-statement",
  "unproven",
  "unplaced-reference",
  "gained-reader",
] as const;
export type Refusal = (typeof REFUSALS)[number];

export const APPLIED = { delete: "deleted", unexport: "unexported", keep: "kept" } as const satisfies Record<Disposition, string>;
export type Outcome = (typeof APPLIED)[Disposition] | Refusal;

/** One table row, its key split. A key that names no top-level declaration has no `name`. */
export interface Row {
  readonly key: string;
  readonly disposition: Disposition;
  readonly path: string;
  readonly name: string | null;
}

/** One row's end: what the run did with it, and the evidence behind a refusal. */
export interface RowOutcome {
  readonly key: string;
  readonly outcome: Outcome;
  readonly detail: string;
}

/** One edit a file gets: the row's declaration goes or loses its export, or one export specifier of it goes. */
export interface EditOrder {
  readonly key: string;
  readonly action: "delete" | "unexport" | "drop-export";
  /** The declared name for a declaration order, the exported name for a `drop-export`. */
  readonly name: string;
  /** The key `pnpm unwired graph-sites --reconcile` matches: the declaration's `<path>:<Name>`, without ` (type)`, or the export site's key. */
  readonly site: string;
  /**
   * The files a `drop-export` specifier may re-export from: the row's file, then each file the report plans an export
   * site in, so a barrel chain resolves. A specifier of the same name from any other module is another declaration.
   */
  readonly sources: readonly string[];
}

/** What the edit pass found for one order: the nodes it would remove or unexport. */
export interface Matched {
  readonly site: string;
  readonly key: string;
  readonly action: EditOrder["action"];
  readonly matched: number;
}

// A declaration order needs at least one declaration (overloads and merges are several); a `drop-export` order is one
// planned site, so it must match exactly one specifier, or the edit would remove a specifier the report never planned.
const lands = (order: EditOrder, found: Matched | undefined): boolean =>
  found !== undefined && (order.action === "drop-export" ? found.matched === 1 : found.matched > 0);

/** The rows whose orders the edit pass did not each find exactly as the report planned them. */
export function unlanded(edits: Readonly<Record<string, readonly EditOrder[]>>, found: readonly Matched[]): readonly string[] {
  const bySite = new Map(found.map((each) => [`${each.action} ${each.site}`, each]));
  const short = Object.values(edits)
    .flat()
    .filter((order) => !lands(order, bySite.get(`${order.action} ${order.site}`)));
  return [...new Set(short.map(({ key }) => key))];
}

const ROW_KEY = /^(?<path>[^:]+):(?<name>[A-Za-z_$][\w$]*)(?: \(type\))?$/u;

const planDisposition: PlanReader<Disposition> = (value, at) => {
  const text = planString(value, at);
  const disposition = DISPOSITIONS.find((each) => each === text);
  if (disposition === undefined) {
    throw new PlanError(at, `one of ${DISPOSITIONS.join(", ")}`);
  }
  return disposition;
};

/** The table: a list of rows keyed by `key`, each with a `disposition`; any other member is the review's note. */
export const readTable: PlanReader<readonly Row[]> = (value, at) =>
  [...planSites((record, where) => planField(record, where, "disposition", planDisposition), "key")(value, at)].map(([key, disposition]) => {
    const groups = ROW_KEY.exec(key)?.groups;
    return { key, disposition, path: groups?.["path"] ?? "", name: groups?.["name"] ?? null };
  });

/** The `graph-sites` target a row asks: `<path>#<Name>`. */
export const targetOf = (row: Row): string => `${row.path}#${row.name ?? ""}`;

/** What a survey reports for one row it found in its file: the refusal its shape earns, if any. */
export interface Surveyed {
  readonly key: string;
  readonly refusal: Refusal | null;
  readonly detail: string;
}

/** One planned site of a target, as `pnpm unwired graph-sites` writes it. */
interface PlannedSite {
  readonly key: string;
  readonly path: string;
  readonly kind: string;
  readonly rowKey: string | undefined;
}

/** What a run needs of one target's plan. */
export interface TargetSites {
  readonly control: string;
  readonly sites: readonly PlannedSite[];
  readonly unplaced: number;
}

const readSite: PlanReader<PlannedSite> = (value, at) => {
  const site = planObject(value, at);
  return {
    key: planField(site, at, "key", planString),
    path: planField(site, at, "path", planString),
    kind: planField(site, at, "kind", planString),
    rowKey: optionalField(site, at, "rowKey", planString),
  };
};

const unplacedCount: PlanReader<number> = (value, at) => {
  const counts = planObject(value, at);
  return Object.keys(counts).reduce((total, reason) => total + planField(counts, at, reason, planNumber), 0);
};

/**
 * A `pnpm unwired graph-sites` report, each target by what it asked. A report scoped by `--files` cannot see a reader
 * outside its prefixes, so only a whole-tree report proves a row.
 */
export const readSitesReport: PlanReader<ReadonlyMap<string, TargetSites>> = (value, at) => {
  const report = planObject(value, at);
  if (planField(report, at, "scope", planValue) !== null) {
    throw new PlanError(memberAt(at, "scope"), "null: a whole-tree report, run without --files, since a scoped one cannot see a reader outside its prefixes");
  }
  const targets = planField(
    report,
    at,
    "targets",
    planList((entry, where) => {
      const target = planObject(entry, where);
      return [
        planField(target, where, "asked", planString),
        {
          control: optionalField(target, where, "control", planString) ?? "",
          sites: planField(target, where, "sites", planList(readSite)),
          unplaced: planField(target, where, "unplaced", unplacedCount),
        },
      ] as const;
    }),
  );
  return new Map(targets);
};

const EXPORT_KIND = "export";
const DECLARATION_KIND = "declaration";
const FOUND = "declaration-found";

// The exported name an export site's row key names: the part after its file.
const exportedName = (site: PlannedSite): string | undefined => site.rowKey?.slice(site.rowKey.lastIndexOf(":") + 1);

/** The sites a row's disposition does not account for: each is a reader the review did not see. */
function readersOf(row: Row, sites: readonly PlannedSite[]): readonly PlannedSite[] {
  return sites.filter(
    (site) =>
      !(site.kind === DECLARATION_KIND && site.path === row.path) && site.kind !== EXPORT_KIND && !(row.disposition === "unexport" && site.path === row.path),
  );
}

const refused = (row: Row, outcome: Refusal, detail: string): RowOutcome => ({ key: row.key, outcome, detail });

// A named row that can reach the edit orders: every disposition but keep.
type OrderableRow = Row & { readonly name: string; readonly disposition: Exclude<Disposition, "keep"> };

// A row settled before any survey, or null with the row the edit pass can order: a keep, or a row on the published
// plugin surface, which guests import and call from outside the tree, where no review sees a reader.
type SettledRow = { readonly outcome: RowOutcome } | { readonly outcome: null; readonly row: OrderableRow };

function settledRow(row: Row & { readonly name: string }): SettledRow {
  if (row.disposition === "keep") {
    return { outcome: { key: row.key, outcome: APPLIED.keep, detail: "" } };
  }
  const entry = publishingEntry(row.path);
  if (entry !== null) {
    return { outcome: refused(row, "published", `${row.path} is on the published plugin surface (${entry.id}): ${entry.why}`) };
  }
  return { outcome: null, row: { ...row, disposition: row.disposition } };
}

// The checker's verdict on a row the survey found whole: refused, or the export sites that go with it.
function judged(row: Row, target: TargetSites | undefined): { readonly refusal: RowOutcome } | { readonly exports: readonly PlannedSite[] } {
  if (target === undefined || target.control !== FOUND) {
    const detail = target === undefined ? `the sites report does not plan ${targetOf(row)}` : `the sites report's control is ${target.control}`;
    return { refusal: refused(row, "unproven", detail) };
  }
  if (target.unplaced > 0) {
    return { refusal: refused(row, "unplaced-reference", `${String(target.unplaced)} reference(s) the checker could not place`) };
  }
  const readers = readersOf(row, target.sites);
  if (readers.length > 0) {
    return { refusal: refused(row, "gained-reader", readers.map((site) => site.key).join(", ")) };
  }
  // The survey refused a default export in the declaring file, and any other file must import the name to export it.
  return { exports: target.sites.filter((site) => site.kind === EXPORT_KIND) };
}

/** What a join decides: every row's outcome, the edit orders by file, and the reconcile reasons. */
export interface Joined {
  readonly outcomes: readonly RowOutcome[];
  readonly edits: Readonly<Record<string, readonly EditOrder[]>>;
  /**
   * One `<site key> <reason>` line for each planned site the edit pass does not key: every site of a row the join refused,
   * and an unexported row's reads in its own file. `pnpm unwired graph-sites --reconcile --explained` reads them, so a key
   * it still reports unexplained is a site no outcome accounts for.
   */
  readonly explained: readonly string[];
}

/** Every row's outcome and the edit orders by file, from the table, the survey of each declaring file and the report. */
export function joinRows(rows: readonly Row[], surveyed: ReadonlyMap<string, Surveyed>, report: ReadonlyMap<string, TargetSites>): Joined {
  const edits: Record<string, EditOrder[]> = {};
  const explained: string[] = [];
  const explain = (sites: readonly PlannedSite[], reason: string): void => {
    explained.push(...sites.map((site) => `${site.key} ${reason}`));
  };
  const order = (file: string, each: EditOrder): void => {
    edits[file] = [...(edits[file] ?? []), each];
  };
  const outcomes = rows.map((row): RowOutcome => {
    if (row.name === null) {
      return refused(row, "not-an-export-row", "the key names no top-level declaration as <path>:<Name>");
    }
    const settled = settledRow({ ...row, name: row.name });
    if (settled.outcome !== null) {
      return settled.outcome;
    }
    const orderable = settled.row;
    const survey = surveyed.get(orderable.key);
    if (survey === undefined) {
      return refused(orderable, "moved", `${orderable.path} declares no ${orderable.name}`);
    }
    if (survey.refusal !== null) {
      return refused(orderable, survey.refusal, survey.detail);
    }
    const target = report.get(targetOf(orderable));
    const verdict = judged(orderable, target);
    if ("refusal" in verdict) {
      const { outcome, detail } = verdict.refusal;
      explain(target?.sites ?? [], `${outcome}: ${detail}`);
      return verdict.refusal;
    }
    // A delete's sites are all keyed; an unexport keeps the reads in its own file, which the edit pass leaves alone.
    explain(
      (target?.sites ?? []).filter((site) => site.kind !== DECLARATION_KIND && site.kind !== EXPORT_KIND),
      `${APPLIED.unexport}: a read in its own file stays`,
    );
    const sources = [...new Set([orderable.path, ...verdict.exports.map((site) => site.path)])];
    order(orderable.path, {
      key: orderable.key,
      action: orderable.disposition,
      name: orderable.name,
      site: `${orderable.path}:${orderable.name}`,
      sources,
    });
    for (const site of verdict.exports) {
      order(site.path, {
        key: orderable.key,
        action: "drop-export",
        name: exportedName(site) ?? orderable.name,
        site: site.key,
        sources,
      });
    }
    return { key: orderable.key, outcome: APPLIED[orderable.disposition], detail: "" };
  });
  return { outcomes, edits, explained };
}

const readOrder: PlanReader<EditOrder> = (value, at) => {
  const order = planObject(value, at);
  const action = planField(order, at, "action", planString);
  if (action !== "delete" && action !== "unexport" && action !== "drop-export") {
    throw new PlanError(`${at}.action`, "delete, unexport or drop-export");
  }
  return {
    key: planField(order, at, "key", planString),
    action,
    name: planField(order, at, "name", planString),
    site: planField(order, at, "site", planString),
    sources: planField(order, at, "sources", planStrings),
  };
};

/** The edit orders the workflow hands the edit pass, by file. */
export const readOrders: PlanReader<ReadonlyMap<string, readonly EditOrder[]>> = planEntries(planList(readOrder));
