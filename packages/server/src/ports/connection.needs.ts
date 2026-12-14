import type { EmbeddingTask, WidthProbe } from "@orb/contracts/embeddings";
import type { EmbedTargetRefusal, SpaceMove, UserConnection } from "@orb/contracts/inference";
import type { AdmittedFunder, AutomationRuleId, UserId } from "@orb/kit/ids";

/** The owned row that would serve this target, with any proposed edits validated before resolution. */
interface PreviewTargetMoveArgs {
  readonly ownerId: AdmittedFunder;
  readonly task: EmbeddingTask;
  readonly via: EmbeddingTask;
  readonly connection: UserConnection;
  /** @remarks An `at-write` move is reported unproven. The executor re-reads the stored row before it spends, so a
   *  paused row can never fund the probe; the write that switches it on probes inside the owner's write queue and
   *  undoes itself on a refusal. */
  readonly widthProbe: WidthProbe;
}

/** Bring the owner's stored targets in line with what their vector bindings resolve to now. */
export type SyncTargetGenerationsOp = (ownerId: UserId) => Promise<EmbedTargetRefusal | null>;

const UNMOVED_TARGET_KINDS = ["skip", "unresolved"] as const;
/** A target move preview that moves nothing: the target is skipped, or its binding does not resolve yet. */
export type UnmovedTargetKind = (typeof UNMOVED_TARGET_KINDS)[number];

/** Prove the prospective move without publishing a target or writing the proposed connection. The proof resolves the
 *  proposed encoder, so it takes the caller's `Signal`; an `at-write` width probe answers the move without probing. */
export type PreviewTargetMoveOp<Signal> = (
  args: PreviewTargetMoveArgs & { readonly signal: Signal },
) => Promise<
  | { readonly kind: "move"; readonly spaceMove: SpaceMove }
  | { readonly kind: UnmovedTargetKind }
  | { readonly kind: "refused"; readonly refusal: EmbedTargetRefusal }
>;

/** Is this automation rule authored by this user? Answered by automation, asked by connection bindings. */
export type RuleOwnedBy = (ruleId: AutomationRuleId, userId: UserId) => Promise<boolean>;
