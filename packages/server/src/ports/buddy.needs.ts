import type { BuddyHatchFireRecord } from "@orb/contracts/buddy";

/** Why the rule mint would refuse `predicateCel` on a rule of this scope (`global`: no chat), or `null` when it passes. */
export type CheckRuleCondition = (params: { readonly global: boolean; readonly predicateCel: string }) => string | null;

/** What a fire caused by a hatch hands the trace writer: the owner and the timestamp are the buddy's to supply from
 *  the asset and the root clock, so no caller states either. */
export type BuddyHatchFire = Omit<BuddyHatchFireRecord, "kind" | "at" | "ownerUserId">;
