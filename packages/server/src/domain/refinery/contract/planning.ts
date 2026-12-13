import type { Principal } from "@orb/contracts/identity";
import type { ResolveUtilityPresetParams } from "@orb/contracts/preset";
import type { ResolveArgs, Resolved, ResolveOutcome, WordedIntentOp } from "@orb/inference";
import type { AdmittedFunder, UserId } from "@orb/kit/ids";

/** Cached editor facts may name a bound connection that background work cannot fund. */
export type ResolveStructuredBinding = (ownerId: AdmittedFunder, signal: AbortSignal) => Promise<Resolved<"structured"> | null>;

/** Resolution consumes an honest, row-derived Principal; refinery never constructs authority. */
export interface StructuredBindingDeps {
  readonly resolve: (args: ResolveArgs<"structured">) => Promise<ResolveOutcome<"structured">>;
  readonly principalOf: (userId: UserId) => Promise<Principal>;
}

/** Draft planning uses the owner's live binding and Utility preset, never a default account. */
export interface SchemaPlanDeps {
  readonly resolveStructuredBinding: ResolveStructuredBinding;
  readonly resolveUtilityPresetParams: ResolveUtilityPresetParams;
  /** A refinery item's word lists expanded once, for the route the preview reads. */
  readonly wordedIntent: WordedIntentOp;
}
