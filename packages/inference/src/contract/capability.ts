import type {
  AttemptCite,
  Capability,
  CapabilityOverride,
  DeclaredCapabilityPatch,
  EmbeddingCapability,
  LeafKeys,
  ModelKind,
  RerankCapability,
  RouteKey,
  ToolChoiceForm,
} from "@orb/contracts/inference";
import type { LookupText, ModelId } from "@orb/kit/ids";
import type { RouteScope } from "./identity.ts";
import type { ScrubbedWarning } from "./scrubbed.ts";

/** The window a server runs where the request cannot set one, and whether that figure is only its floor. */
export interface ServedWindow {
  readonly window: number;
  readonly estimated: boolean;
}

/** What the server does with each tool-choice form and the parallel switch, as its catalog reader states it. */
export interface ServerToolChoice extends Readonly<Record<ToolChoiceForm, boolean>> {
  readonly parallel: boolean;
  /** The forms hold for the model's engine, so a route that converts its request onto that engine forces no more of
   *  them than the chat route does. Only `required` is read: no engine fact states `named` or `none` as not carried. Absent:
   *  the facts are the chat route's alone. */
  readonly engine?: true | undefined;
}

/** A leaf a statement names: its keys, and a closed set's member when the statement names one member alone. */
export interface LeafPick {
  readonly keys: LeafKeys<"generation"> | LeafKeys<"embedding"> | LeafKeys<"rerank">;
  readonly member?: string;
}

/** The leaves more than one source states a guess about, named once. */
export const LEAF_PICKS = {
  window: { keys: ["context", "window"] },
  maxInputTokens: { keys: ["context", "maxInputTokens"] },
  embeddingWindow: { keys: ["maxInputTokens"] },
  inputText: { keys: ["input"], member: "text" },
  // A router's catalog names every reasoning model an effort model without knowing the upstream's own mode.
  reasoningMode: { keys: ["reasoning", "mode"] },
} as const satisfies Readonly<Record<string, LeafPick>>;

/** One source's statement: what it states, and the leaves among them it states only as a guess. One source can state
 *  a leaf as a fact or as a guess (a server's stated window and its floor for an unstated one), so the guess is the
 *  source's to say, beside the value. */
export interface Stated<Patch> {
  readonly patch: Patch;
  readonly guesses: readonly LeafPick[];
  /** The leaves a second list of the same source decided, stated after the patch with that list's cite, so the
   *  explanation names the list on those leaves alone. */
  readonly cited?: { readonly patch: Patch; readonly cite: AttemptCite } | undefined;
}

export type GenerationPatch = NonNullable<CapabilityOverride["generation"]>;

// The patch each model kind's advertised statement carries.
interface KindPatch {
  readonly generation: GenerationPatch;
  readonly embedding: Partial<EmbeddingCapability>;
  readonly rerank: Partial<RerankCapability>;
}

/** A model list's statement, keyed by the kind it describes. A fold reads only its own kind's statement, because the
 *  resolved kind can differ from the list's (a declared kind wins) and a same-named leaf of another kind is no
 *  evidence about this one. */
export type AdvertisedStatement = { readonly [K in ModelKind]: Stated<KindPatch[K]> & { readonly kind: K } }[ModelKind];

/** What the resolver assembled for one (connection × model), lowest tier last. */
export interface Evidence {
  /** The connection's own statements, lowest first: its facts on every route, then its entry for the route this fold
   *  reads. */
  readonly declared?: readonly DeclaredCapabilityPatch[] | undefined;
  readonly measured?: readonly CapabilityOverride[] | undefined;
  readonly advertised?: AdvertisedStatement | undefined;
  /** Whether the advertised tier actually read a model list for this row. A builtin catalog, a wire with no list and
   *  a mirror the warm could not fill all read none — their empty advertised arm is "no list", not "no row". */
  readonly catalogRead: boolean;
  readonly curated?: readonly CapabilityOverride[] | undefined;
  /** What another route's catalog states about a generation model (`packages/inference/src/capability/sources/sibling-route/`). */
  readonly siblingRoute?: SiblingStatement | undefined;
}

/** Another route's statement about a model: what it copied, and whether it found the model under its exact name. A
 *  statement found only under the model's key states every leaf it copied as a guess, so the guesses are the patch's own
 *  leaves and never a second list. */
export interface SiblingStatement {
  readonly patch: GenerationPatch;
  readonly exact: boolean;
}

export interface SynthesizedCapability {
  readonly capability: Capability;
  readonly warnings: readonly ScrubbedWarning[];
}

export interface CompiledRow {
  readonly row: CapabilityOverride;
  readonly model: RegExp | null;
  /** The row's id list, each id folded to its model key and lower case, so an id list matches every spelling a
   *  case-blind regex row does. A folded key is a lookup, not a served name. */
  readonly ids: ReadonlySet<LookupText<ModelId>> | null;
}

/** What a resolver asks the row tiers with: the model (folded by the matcher) and the route it resolved on, or only
 *  the provider and wire when no route is chosen yet. */
export interface RowQuery {
  readonly model: LookupText<ModelId>;
  readonly route: RouteKey | RouteScope;
}
