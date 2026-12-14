// `pnpm unwired graph-sites --reconcile`: a codemod's keyed dry run against the checker's site plan. Each key lands in
// one bucket: on both sides, on the checker's side only (a site the codemod's syntax cannot reach), or on the codemod's
// side only (a lookalike the codemod must not touch). A one-sided key the lane has not explained fails the run.
//
// - The codemod's keys are the `site` of each entry its keying mode reports under `keyed` (`KEYED` and `keyPositions`
//   in tooling/src/codemods/lib/positions.ts). That module runs in the codemod sandbox, which Node cannot load, so the
//   two field names are restated here.
// - A checker site matches a codemod key by its site key or, for a declaration, import or export, by its row key: a
//   codemod keys a planned declaration by its row key.

import type { HitKind } from "../engine/literal-hits.ts";
import type { Origin } from "./provenance.ts";

const KEYED = "keyed";
const SITE = "site";

/** A checker site the codemod did not key, with what hides it from a syntax census, and the lane's reason when given. */
export interface CheckerOnly<Kind extends string = string, Tag extends string = string> {
  readonly key: string;
  readonly kind: Kind;
  readonly hides: readonly Tag[];
  readonly explained: string | null;
  /** `--provenance`: the commit that last wrote the site's line. */
  readonly origin?: Origin | null;
}

/** A codemod key no checker site carries, and the lane's reason when given. */
export interface CodemodOnly {
  readonly key: string;
  readonly explained: string | null;
}

/** The three buckets, the one-sided keys no reason covers, and the text-only hits by kind beside them. */
export interface Reconcile<Kind extends string = string, Tag extends string = string> {
  readonly codemodKeys: number;
  readonly both: readonly string[];
  readonly checkerOnly: readonly CheckerOnly<Kind, Tag>[];
  readonly codemodOnly: readonly CodemodOnly[];
  readonly unexplained: number;
  readonly textOnly: Readonly<Partial<Record<HitKind, number>>>;
}

/** What a reconcile reads: the codemod's keys and the lane's reasons for one-sided keys. */
export interface ReconcileAsk {
  readonly keys: readonly string[];
  readonly explained: ReadonlyMap<string, string>;
}

// The `site` of each entry of one `keyed` list.
const entrySites = (entries: readonly unknown[]): readonly string[] =>
  entries.flatMap((entry) => {
    const site: unknown = typeof entry === "object" && entry !== null ? Object.getOwnPropertyDescriptor(entry, SITE)?.value : undefined;
    return typeof site === "string" ? [site] : [];
  });

// Every `site` under a `keyed` list, at any depth of one event: a run's step outputs hold one entry per transformed file.
function keyedSites(value: unknown): readonly string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item: unknown) => keyedSites(item));
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }
  return Object.entries(value).flatMap(([field, inner]: [string, unknown]) =>
    field === KEYED && Array.isArray(inner) ? entrySites(inner) : keyedSites(inner),
  );
}

/** The site keys a codemod's keyed dry run (`--format jsonl`) reports, each once, in stream order.
 *  @throws When a line is not JSON. */
export function readCodemodKeys(stream: string): readonly string[] {
  const keys = stream
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => keyedSites(JSON.parse(line)));
  return [...new Set(keys)];
}

/** The lane's reasons, one `<key> <reason>` per line.
 *  @throws When a line names a key and no reason. */
export function readExplained(text: string): ReadonlyMap<string, string> {
  const reasons = new Map<string, string>();
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") {
      continue;
    }
    const space = trimmed.search(/\s/u);
    const reason = space === -1 ? "" : trimmed.slice(space).trim();
    if (reason === "") {
      throw new Error(`${trimmed}: an explained key needs its reason after it`);
    }
    reasons.set(trimmed.slice(0, space), reason);
  }
  return reasons;
}

// What a reconcile reads of a site plan's target, by shape: site-plan.ts calls it, so this module imports nothing from it.
interface PlannedTarget<Kind extends string, Tag extends string> {
  readonly sites: readonly {
    readonly key: string;
    readonly rowKey?: string;
    readonly kind: Kind;
    readonly hides: readonly Tag[];
    readonly provenance?: { readonly origin: Origin | null };
  }[];
  readonly textOnly?: { readonly kinds: Readonly<Partial<Record<HitKind, number>>> } | null;
}

/** Each planned site and codemod key in its bucket. */
export function reconcileOf<Kind extends string, Tag extends string>(
  targets: readonly PlannedTarget<Kind, Tag>[],
  { keys, explained }: ReconcileAsk,
): Reconcile<Kind, Tag> {
  const codemod = new Set(keys);
  const sites = targets.flatMap(({ sites: planned }) => planned);
  const matched = (site: (typeof sites)[number]): boolean => codemod.has(site.key) || (site.rowKey !== undefined && codemod.has(site.rowKey));
  const checker = new Set(sites.flatMap(({ key, rowKey }) => (rowKey === undefined ? [key] : [key, rowKey])));
  const checkerOnly = sites
    .filter((site) => !matched(site))
    .map(({ key, kind, hides, provenance }) => ({
      key,
      kind,
      hides,
      explained: explained.get(key) ?? null,
      ...(provenance === undefined ? {} : { origin: provenance.origin }),
    }));
  const codemodOnly = keys.filter((key) => !checker.has(key)).map((key) => ({ key, explained: explained.get(key) ?? null }));
  const textOnly: Partial<Record<HitKind, number>> = {};
  for (const [kind, count] of targets.flatMap(({ textOnly: text }) => Object.entries(text?.kinds ?? {}) as [HitKind, number][])) {
    textOnly[kind] = (textOnly[kind] ?? 0) + count;
  }
  return {
    codemodKeys: keys.length,
    both: sites.filter(matched).map(({ key }) => key),
    checkerOnly,
    codemodOnly,
    unexplained: [...checkerOnly, ...codemodOnly].filter(({ explained: reason }) => reason === null).length,
    textOnly,
  };
}
