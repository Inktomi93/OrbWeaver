// Pure fact grammar shared by the connection editor and the Admin provider dialog; the quirk, pricing and capability row
// builders share one shape.

import type { DeclaredCapability, EndpointFeatures, OwnServerFeature } from "@orb/contracts/inference";
import type { KeyChain } from "@orb/kit/objects";

/**
 * The control an Override reveals for ONE fact. These kinds cover every row in both blocks — which is WHY
 * both blocks are flattened to LEAVES. `switch` takes the place of Override for a capability the user declares.
 *
 * STATED DEVIATION FROM THE MOCK (Board B): the drawing joins two composite quirks into one reading row
 * (`sleep endpoints: /is_sleeping · /wake_up`, `price: $x in · $y out`). A joined row reads fine and has no
 * editor, and §5.3a's affordance is ONE OVERRIDE PER FIELD — an Override that silently skips the composite
 * fields is that affordance with holes in it. Splitting them costs one extra line of reading each and makes
 * every row in both blocks overridable through the same four controls.
 */
/** NOT exported: §7.4 keeps an exported UNION in a type home, and no consumer needs
 *  the name — a component types its parameter as `FactRow["edit"]`, which is the same type by construction. */
type FactEdit =
  | { readonly kind: "text" }
  /** `count` ⇒ a whole count above zero typed as people write it ("1,000,000", "128k"), read by `parseCount`. */
  | { readonly kind: "number"; readonly min?: NumberBound; readonly max?: NumberBound; readonly count?: true; readonly whole?: true; readonly positive?: true }
  | { readonly kind: "boolean"; readonly labels?: BooleanLabels }
  /** A capability the user declares on or off: on writes `on` at the leaf, off removes the declaration. There is no
   *  editor and no Reset, because the switch is its own undo. */
  | { readonly kind: "switch"; readonly on: unknown; readonly labels: BooleanLabels }
  | { readonly kind: "list" }
  /** `labelOf` names an option for a reader where its schema word is not plain words; without it an option reads as
   *  itself. Build a labelled one with {@link labelledEnum}, which keys the labels on the options' own union. */
  | { readonly kind: "enum"; readonly options: readonly string[]; readonly labelOf?: (option: string) => string }
  | { readonly kind: "choice"; readonly choices: readonly FactChoice[] }
  /** A closed list of members the leaf may state any subset of, chosen through a multiple select. An empty selection over
   *  a stated set is a stated empty set. The draft is the chosen member values in `members` order. */
  | { readonly kind: "set"; readonly members: readonly FactMember[] };

/** An enum fact whose options read by label: the label map is keyed on the options' own union, so a map for another enum,
 *  or one missing a member, fails `tsc`. */
export function labelledEnum<const O extends string>(options: readonly O[], labels: Readonly<Record<O, string>>): Extract<FactEdit, { readonly kind: "enum" }> {
  return {
    kind: "enum",
    options,
    labelOf: (option): string => {
      const member = options.find((candidate) => candidate === option);
      return member === undefined ? option : labels[member];
    },
  };
}

/** The control of a number fact: whole, above zero and bounded as its server schema says (`fact-bounds.ts`). */
export type NumberEdit = Extract<FactEdit, { readonly kind: "number" }>;

/** How a boolean fact reads when "yes"/"no" would hide what the value means. */
export interface BooleanLabels {
  readonly yes: string;
  readonly no: string;
}

/** One answer of a `choice` fact, for a leaf whose answers are not one scalar each: the label it reads as, the
 *  value its Override writes at the leaf's path, and whether a resolved value reads as it. */
export interface FactChoice {
  readonly label: string;
  readonly writes: unknown;
  readonly matches: (value: unknown) => boolean;
}

/** One member of a `set` fact: the value its Override writes into the set and the label it reads as. */
interface FactMember {
  readonly value: string;
  readonly label: string;
}

/** A bound on the values a number fact takes, and how it reads. */
export interface NumberBound {
  readonly value: number;
  readonly reads: string;
}

/** The connection editor's reading of a `declared` block for ONE route: the model facts every route shares and, under
 *  `features`, the server block with that route's own api features over it. The editor reads and writes this view;
 *  writing it back puts each feature leaf on its own level. */
export type RouteDeclared = Omit<DeclaredCapability, "server" | "routes"> & { readonly features?: EndpointFeatures | undefined };

/** A key chain from a {@link RouteDeclared} view's root (`["features", "prefill"]`, `["generation", "context", "window"]`). */
export type DeclaredKeys = KeyChain<RouteDeclared>;

/** Joins a fact's keys into its page handle. A DOM attribute and a React key are strings, so the page spells one here;
 *  every shape that crosses a boundary names a fact by its key tuple. */
const FACT_ROW_ID_SEPARATOR = ">";

/** A fact's identity on the page: its React key, `data-fact` and the editor's handle for focus and notes. A closed set's
 *  member gets its own handle under its fact's. */
export function factRowId(keys: readonly (string | number)[], member?: string): string {
  return [...keys, ...(member === undefined ? [] : [member])].join(FACT_ROW_ID_SEPARATOR);
}

/** A fact group's handle in the editor's focus map, beside the rows': a door that names the group lands on it. No row id
 *  holds a colon, so the two never meet. */
export function factGroupId(group: FactGroup): string {
  return `group:${group}`;
}

/** A value a write must set beside a row's own leaf, because the schema needs the two together. */
export interface FactSibling {
  readonly keys: DeclaredKeys;
  readonly value: unknown;
}

export interface FactRow {
  /** Where the row reads and writes in the `declared` block: the write target, and joined, the React key and the
   *  row's `data-fact`. */
  readonly keys: DeclaredKeys;
  /** The key column. Plain words except where the string IS the wire's (§5.3a: `prefill` survives raw). */
  readonly name: string;
  /** The resolved value, formatted for reading. */
  readonly value: string;
  /** Where the resolved value came from — only ever what this client can actually prove. */
  readonly source: string;
  /** `true` ⇒ the row's own `declared` block states this field: a colour change and `Reset` instead of
   *  `Override`. */
  readonly overridden: boolean;
  /** `true` ⇒ the value is set somewhere else, which `source` names, so the row offers no `Override`. */
  readonly setElsewhere?: boolean;
  /** `true` ⇒ the value is the fold's floor guess, not a report, and the row has no override yet. */
  readonly estimated?: boolean;
  readonly edit: FactEdit;
  /** What the Override control opens seeded with — the resolved value in the control's own spelling. */
  readonly draft: string;
  /** What the server must be for a yes to be true, and what a wrong yes costs, drawn under the row at all times. */
  readonly needs?: string;
  /** What the row's resolved value costs, drawn under the row beside what it needs; present only for a value that carries one. */
  readonly caveat?: string;
  /** Why the row does nothing while another row is on: its control is disabled and this reason is drawn under it. */
  readonly inactive?: string;
  /** The heading the row reads under, beside the rows that only make sense together with it. */
  readonly group?: FactGroup;
  /** Another row this one depends on, which the row offers to move focus to, with why the reader would go there. */
  readonly seeAlso?: { readonly path: string; readonly name: string; readonly why: string };
  /** What a write must set ALONGSIDE the leaf because the schema requires it: `rangeSchema` needs `min` beside `max`,
   *  so a bare `max` write would not parse, and a price needs its base pair. */
  readonly siblings: readonly FactSibling[];
}

/** One row's static description over `Root`: where it sits, the reading name, the control, and how the raw value reads. */
export interface FactLeaf<Root> {
  readonly keys: KeyChain<Root>;
  readonly name: string;
  readonly edit: FactEdit;
  readonly format?: (value: unknown) => string;
  /** Present ⇒ the leaf renders even when the fold states no value, reading as this, so it can be declared. */
  readonly unset?: string;
  /** What the server must be for a yes to be true, and what a wrong yes costs, drawn under the row at all times. */
  readonly needs?: string;
  /** Present ⇒ an own-server feature: an unset row shows only where the server says the connection can use it
   *  (`ownServerFeatures` on its capability read); a stated value always shows. */
  readonly ownServerFeature?: OwnServerFeature;
  /** Present ⇒ a fact of the provider row alone: the Admin provider dialog edits it, and a connection's editor never offers it. */
  readonly rowOnly?: true;
  /** Present ⇒ the row this one depends on, and why the reader would go there; offered only while that row is shown. */
  readonly seeAlso?: { readonly keys: KeyChain<Root>; readonly why: string };
  /** Present ⇒ while the switch at `keys` is on this row does nothing, so its control is disabled with `why` under it and
   *  its value line reads `state`. */
  readonly inactiveWhile?: { readonly keys: KeyChain<Root>; readonly why: string; readonly state: string };
}

/** The headings related fact rows gather under. A new member fails `tsc` until it has a heading in `FACT_GROUP_LABELS`. */
export const FACT_GROUPS = ["own-server"] as const;
export type FactGroup = (typeof FACT_GROUPS)[number];
