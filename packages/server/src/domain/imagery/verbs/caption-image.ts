import { SIDE_GEN_POSTURES } from "@orb/contracts/preset";
import { resolveSideGenSampling, soleReplyOf } from "@orb/inference";
import type { CaptionImageDeps } from "../contract/generation-ops.ts";
import type { ImageryContext } from "../contract/service.ts";

export function createCaptionImage(deps: CaptionImageDeps): ImageryContext["captionImage"] {
  return async ({ runAs, funder, instruction, bytes, signal }) => {
    const posture = resolveSideGenSampling(SIDE_GEN_POSTURES.caption, await deps.resolveUtilityPresetParams(runAs.userId));
    const rc = await deps.roleClientsFor(funder);
    const res = await rc.summarize([{ systemPrompt: instruction, userPrompt: "Describe the attached image.", images: [bytes] }], { ...posture, signal });
    // An empty reply is a blank text that still costs what its usage reports.
    const reply = soleReplyOf(res);
    const { text, usage } = reply.kind === "answered" ? reply.item : { text: "", usage: reply.usage };
    return { text: text.trim(), costUsd: usage?.costUsd ?? null, estimated: usage?.costProvenance === "estimated" };
  };
}
