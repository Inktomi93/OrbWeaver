import type { GroupConfig } from "@orb/contracts/chat";

/** The output names a person reads, beside {@link GROUP_POLICY_LABELS}. */
export const GROUP_OUTPUT_LABELS: Record<GroupConfig["output"], string> = {
  "per-speaker": "Per-speaker",
  narrator: "Narrator",
};
