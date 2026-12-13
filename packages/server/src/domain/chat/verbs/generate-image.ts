// verb: generateImage — the explicit image-generation surface. Thin: gate → the
// injected `imagery.generatePicture` op → persist ONE caller-authored message whose body is a STRING with n
// `![alt](asset:<id>)` refs (D51 — a message body is stored as a STRING; render blocks are PARSED at render,
// never stored) + one `generated-post` structural link per picture in the SAME append → emit
// `messageCommitted` → return the view. Authorship is the INITIATING principal (§2.2 —
// a user post that happens to contain media; attribution-truthful under D19). The picture itself runs as the
// room host (D298), resolved by imagery through chat's one seat check (`resolveRoomRunAs`); the consent read here
// exists for the member-facing refusal and the stats owner.
// Imagery is caller-blind — it returns blocks + warnings; chat holds the message-write authority. Reuses the
// persist/emit pattern of `turn.ts` `persistUserMessage` (the D26 canon-write dance + the durable-first bus emit).

import type { ChatBusEvent, MessageView, PlainChatWarningCode } from "@orb/contracts/chat";
import { IMAGE_FEATURE_DROPPED_CODE } from "@orb/contracts/chat";
import type { ImageFeatureDropped, ImageryWarning } from "@orb/contracts/imagery";
import { WARNING_CODE } from "@orb/contracts/inference";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { ChatId } from "@orb/kit/ids";
import type { ChatContext, PostNarratorMessageDeps } from "../contract/context.ts";
import type { EmitDurableChatEventOp } from "../contract/engine-context.ts";
import { ChatHostWithoutConsentError, ChatNotFoundError } from "../contract/errors.ts";
import type { GenerateImageParams } from "../contract/params.ts";
import type { ChatService } from "../contract/service.ts";
import { requireParticipant } from "../guard.ts";
import { buildCommittedMessageView, commitCanonAppend, insertCanonMessageStatements, insertMessageAssetStatements } from "../persistence/canon-write.ts";
import { loadParticipants } from "../persistence/participants-read.ts";
import { firstCharacterIdOf } from "../substrate/participant-actor.ts";
import { hostConsentOf } from "../substrate/participants-humans.ts";
import { userMessageDelta } from "../substrate/stats-delta.ts";

type PictureParams = Parameters<ChatContext["generatePicture"]>[0];

/** The alt text stamped on each generated-image ref (one home — no scattered magic string). */
const GENERATED_IMAGE_ALT = "generated image";

/** Chat OWNS its bus warning vocabulary: it maps imagery's native warning codes onto its own `ChatWarningCode`
 *  (the turnAbortNotice precedent — a foreign domain never dictates chat's bus codes). An unmapped imagery code
 *  is dropped rather than emitted as an unknown code. The imagery drop codes:
 *  `image_edit_dropped` = the whole edit strip; `image_count_dropped` and `image_size_dropped` = that knob. The code is
 *  spelled identically across the two vocabularies — a match against this compile-checked `ChatWarningCode` subset yields
 *  the chat code (no re-spell).
 *
 *  The subset is the plain codes only: a detail-bearing code's bus member requires its structured fields, so a bare
 *  `{ code }` emit below is only well-typed while the subset cannot contain one. `image_feature_dropped` is such a code:
 *  it names the fields the wire dropped and rides {@link featureDropEvent}. */
const IMAGERY_WARNING_CODES: readonly PlainChatWarningCode[] = ["image_edit_dropped", "image_count_dropped", "image_size_dropped"];

function toChatWarningCode(imageryCode: string): PlainChatWarningCode | null {
  return IMAGERY_WARNING_CODES.find((code) => code === imageryCode) ?? null;
}

function isFeatureDrop(warning: ImageryWarning): warning is ImageFeatureDropped {
  return warning.code === WARNING_CODE.imageFeatureDropped;
}

function assertNeverDropField(drop: never): never {
  throw new DomainInternalFaultError(`featureDropEvent: unhandled image drop ${JSON.stringify(drop)}`);
}

type ImageFeatureDroppedEvent = Extract<ChatBusEvent, { readonly code: typeof IMAGE_FEATURE_DROPPED_CODE }>;

/** One picture's feature drops as the ONE bus warning that names every dropped field and the value asked for it, so a
 *  picture that lost both its ratio and its seed raises one notice, never two. */
function featureDropEvent(chatId: ChatId, drops: readonly ImageFeatureDropped[]): ImageFeatureDroppedEvent {
  const event: ImageFeatureDroppedEvent = { type: "warning", chatId, code: IMAGE_FEATURE_DROPPED_CODE };
  for (const drop of drops) {
    switch (drop.field) {
      case "aspectRatio":
        event.aspectRatio = drop.value;
        break;
      case "seed":
        event.seed = drop.value;
        break;
      default:
        assertNeverDropField(drop);
    }
  }
  return event;
}

/** Surface a picture's imagery warnings onto the chat `warning` bus so the room can render a notice. Shared by the
 *  explicit generate verb and a rule-fired picture, so both owe the room the same notices. */
export async function emitPictureWarnings(emit: EmitDurableChatEventOp, chatId: ChatId, warnings: readonly ImageryWarning[]): Promise<void> {
  const featureDrops = warnings.filter(isFeatureDrop);
  await Promise.all([
    ...warnings.flatMap((warning) => {
      const code = toChatWarningCode(warning.code);
      return code === null ? [] : [emit({ type: "warning", chatId, code })];
    }),
    ...(featureDrops.length === 0 ? [] : [emit(featureDropEvent(chatId, featureDrops))]),
  ]);
}

export function createGenerateImage(ctx: ChatContext, deps: PostNarratorMessageDeps): Pick<ChatService, "generateImage"> {
  return {
    generateImage: async ({ principal, gallery, ...pictureParams }: GenerateImageParams): Promise<MessageView> => {
      const { chatId, prompt } = pictureParams;
      const { admission } = await requireParticipant(ctx, principal, chatId);
      const participants = await loadParticipants(ctx.db, chatId);
      // The picture runs on the host's connections, so a room with no host, or a host outside the consent set
      // (disabled), refuses as a turn does (`loadRoom`): no member spends a gone or disabled host's inference.
      const consent = await hostConsentOf(ctx, participants);
      if (consent.kind === "hostless") {
        throw new ChatNotFoundError(chatId);
      }
      if (consent.kind === "withheld") {
        throw new ChatHostWithoutConsentError(chatId);
      }
      const { hostUserId } = consent;
      // The picture joins the gallery of the character it was generated for: the named subject, else the room's
      // first character, never every member. Imagery adds it only when the run-as principal owns that character and
      // chat's seat check admits it: that check refuses a member's subject the room does not seat before this is read,
      // and files a member's picture into no host gallery while the host's member-pictures switch is off.
      const galleryCharacterId = gallery === false ? null : (pictureParams.subjectCharacterId ?? firstCharacterIdOf(participants));
      const picture = await ctx.generatePicture({
        caller: principal,
        ...pictureParams,
        ...(galleryCharacterId !== null ? ({ gallery: { subjectCharacterId: galleryCharacterId } } satisfies Pick<PictureParams, "gallery">) : {}),
      });

      // ONE message body STRING: the prompt (if any) + one markdown image ref per generated asset (D51).
      const refs = picture.images.map((img) => `![${GENERATED_IMAGE_ALT}](asset:${img.assetId})`).join("\n");
      const trimmed = prompt?.trim() ?? "";
      const body = trimmed.length > 0 ? `${trimmed}\n\n${refs}` : refs;

      // THE CLAIM GOES HERE: claiming is the one-way husk→real transition — it publishes the
      // room into every member's library and replays the creation-time economics — so it must not be spent on
      // a generation that never produced anything. By this line the picture exists and is durable, so the only
      // way the post fails is a DB fault. The ordering invariant is preserved on the other side: the claim
      // still precedes the canon WRITE (a claim after the write double-counts this row in the replay).
      const claim = await deps.claimChat(admission);

      // The provider result is already paid-for and durable by here. A concurrent canon writer may have read
      // the same head; on that one expected collision the SHARED retry (`commitCanonAppend`) discards only the
      // attempted allocation, re-reads the head, and mints fresh ids. `generatePicture` is never called again.
      const view = await commitCanonAppend(ctx.db, claim, (seq) => {
        const params = {
          messageId: ctx.newMessageId(),
          variantId: ctx.newMessageVariantId(),
          chatId,
          seq,
          role: "user" as const,
          authorUserId: principal.userId,
          personaId: null,
          now: ctx.now(),
          variant: { content: body },
        };
        const statements = [
          ...insertCanonMessageStatements(ctx.db, params),
          ...insertMessageAssetStatements(ctx.db, {
            rows: picture.images.map((image) => ({
              id: ctx.newMessageAssetId(),
              messageId: params.messageId,
              assetId: image.assetId,
            })),
            origin: "generated-post",
            now: params.now,
          }),
        ];
        ctx.applyStatsDelta(statements, ctx.db, userMessageDelta({ ownerId: hostUserId, characterId: null, content: body, now: params.now }));
        return { statements, result: buildCommittedMessageView(params) };
      });
      await deps.emit({ type: "messageCommitted", chatId, messageId: view.id, view });
      // Surface any imagery warning (e.g. an avatar reference / edit dropped for a non-edit model — doc 03 §2)
      // onto the one chat `warning` bus so the client can render a notice; the message itself still committed.
      await emitPictureWarnings(deps.emit, chatId, picture.warnings);
      // PD user-bus lane: a new image message moved chat-list recency → fan `chatsChanged` (list-only) to every
      // present human member (cross-device + multi-human).
      await ctx.emitChatChanged(chatId);
      return view;
    },
  };
}
