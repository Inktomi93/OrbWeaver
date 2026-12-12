import { SIDE_GEN_POSTURES } from "@orb/contracts/preset";
import { resolveSideGenSampling, soleReplyOf } from "@orb/inference";
import type { CaptionImageDeps } from "../contract/generation-ops.ts";
import type { ImageryContext } from "../contract/service.ts";

export function createCaptionImage(deps: CaptionImageDeps): ImageryContext["captionImage"] {
  return async ({ runAs, instruction, bytes, signal }) => {
    const posture = resolveSideGenSampling(SIDE_GEN_POSTURES.caption, await deps.resolveUtilityPresetParams(runAs.userId));
    const rc = await deps.roleClientsFor(runAs.userId);
    const res = await rc.summarize([{ systemPrompt: instruction, userPrompt: "Describe the attached image.", images: [bytes] }], { ...posture, signal });
    // An empty reply is a blank text that cost nothing the provider stated.
    const reply = soleReplyOf(res);
    if (reply.kind === "empty") {
      return { text: "", costUsd: null, estimated: false };
    }
    const { text, usage } = reply.item;
    return { text: text.trim(), costUsd: usage.costUsd ?? null, estimated: usage.costProvenance === "estimated" };
  };
}
