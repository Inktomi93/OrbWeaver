import type { Capability, CapabilityOverride, DeclaredCapability, EmbeddingCapability, RerankCapability, ResolvedWarning } from "@orb/contracts/inference";
import type { LookupText, ModelId } from "@orb/kit/ids";
import type { RouteKey, RouteScope } from "./identity.ts";

/** The window a server runs where the request cannot set one, and whether that figure is only its floor. */
export interface ServedWindow {
  readonly window: number;
  readonly estimated: boolean;
}

/** What the server does with each tool-choice form and the parallel switch, as its catalog reader states it. */
export interface ServerToolChoice {
  readonly required: boolean;
  readonly named: boolean;
  readonly none: boolean;
  readonly parallel: boolean;
}

/** What the resolver assembled for one (connection × model), lowest tier last. */
export interface Evidence {
  readonly declared?: DeclaredCapability | null | undefined;
  readonly measured?: readonly CapabilityOverride[] | undefined;
  readonly advertised?: NonNullable<CapabilityOverride["generation"]> | Partial<EmbeddingCapability> | Partial<RerankCapability> | undefined;
  /** Whether the advertised tier actually read a model list for this row. A builtin catalog, a wire with no list and
   *  a mirror the warm could not fill all read none — their empty advertised arm is "no list", not "no row". */
  readonly catalogRead: boolean;
  readonly curated?: readonly CapabilityOverride[] | undefined;
  /** What another route's catalog states about a generation model (`capability/sources/sibling-route/`). */
  readonly siblingRoute?: NonNullable<CapabilityOverride["generation"]> | undefined;
}

export interface SynthesizedCapability {
  readonly capability: Capability;
  readonly warnings: readonly ResolvedWarning[];
}

export interface CompiledRow {
  readonly row: CapabilityOverride;
  readonly model: RegExp | null;
  /** The row's id list, each id folded to its model key, so an id list matches every spelling a regex row does. */
  readonly ids: ReadonlySet<ModelId> | null;
}

/** What a resolver asks the row tiers with: the model (folded by the matcher) and the route it resolved on, or only
 *  the provider and wire when no route is chosen yet. */
export interface RowQuery {
  readonly model: LookupText<ModelId>;
  readonly route: RouteKey | RouteScope;
}
