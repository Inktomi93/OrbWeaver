// The multimodal caption step (doc 02 §3) — INTERNAL (not an ImageryService member; the §9 reject list bans a
// second captioner front door). Reads the subject's avatar and captions it through the ONE vision op
// (captionImage → the summarize-with-images lane, D45/D47-6). Returns `null` when there is nothing to caption
// (no subject, or the subject has no avatar) — the caller (resolvePrompt) then FALLS BACK to text extraction,
// because multimodal is a QUALITY upgrade to the same intent, not a hard requirement (failing the whole
// generation over a cosmetic gap punishes the user). A factory (createCaptionAvatar) so resolvePrompt receives
// it INJECTED at service.ts (verb-to-verb value deps are wired at the composition root — domain-no-cross-verb).

import { PromptExtractionFailedError } from "../contract/errors.ts";
import type { CaptionAvatar, ImageryContext } from "../contract/service.ts";
import { recordPromptSpend } from "../persistence/prompt-spend.ts";
import { processReply } from "../substrate/process-reply.ts";

export function createCaptionAvatar(ctx: ImageryContext): CaptionAvatar {
  return async (args) => {
    if (args.subjectCharacterId === undefined) {
      return null;
    }
    const card = await ctx.getCard(args.runAs, args.subjectCharacterId);
    if (card.avatarAssetId === null) {
      return null;
    }
    const { bytes } = await ctx.readAsset(args.runAs, card.avatarAssetId);
    // The card, avatar, instruction and spend are all the run-as principal's (D298): the host owns a room's
    // characters, and `character.get` is owner-only, so a member's own principal would never find them.
    // The instruction is its per-mode override ⊕ the shipped catalog default (⑫).
    const instruction = await ctx.resolveCaptionInstruction(args.runAs, args.mode);
    const { text, costUsd, estimated } = await ctx.captionImage({ runAs: args.runAs, funder: args.funder, bytes, instruction, signal: args.signal });
    await recordPromptSpend(ctx, { kind: "image-caption", ownerId: args.runAs.userId, costUsd, estimated });
    const prompt = processReply(text);
    if (prompt.length === 0) {
      throw new PromptExtractionFailedError(`imagery: the vision caption for mode "${args.mode}" produced no usable keywords`);
    }
    return { prompt, costUsd };
  };
}
