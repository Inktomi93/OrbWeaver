// tool — the D48 `generate_image` tool projection. Registered ONCE at entry/compose
// (the owning-domain closure idiom — tool-use never imports imagery); the handler closes over the injected
// `imagery.generatePicture` op and reads the acting principal + chat from the exec context per invocation.
// The picture is a room picture asked for by the human who started the turn (D298): the handler passes that starter
// to chat's one seat check, so a member-started portrait refuses while the host's member-pictures switch is off and
// the member stays the extraction viewer. The turn's own host principal is the starter only when the host started it.
// The automation `generate_image` action arm is a SEPARATE consumer of the SAME `generateImageActionArgsSchema`
// + op; this file only wires the tool. The capability ceiling is `null` (member floor — any present member may
// generate).
//
// The tool's MODEL-facing wire args are the action-arm vocabulary MINUS three fields (the rest projects to
// JSON Schema for the wire — @orb/kit/json-schema):
//   • `quiet` — a tool result always returns to the recurse loop, so there is nothing to suppress (it is the
//     automation ARM's post-vs-return knob, doc 04 §1/§2);
//   • `subjectCharacterId` — an internal typeid the MODEL cannot know or produce, and whose strict-parse
//     `typeIdSchema` carries a `.transform()` that `z.toJSONSchema` cannot represent (D79 projection). Subject
//     targeting is the human/config-authored automation arm's surface, not the model's;
//   • `useAvatarReference` — inert without a `subjectCharacterId` (B3 needs a subject), so it rides the arm too.

import type { GenerateImageToolResult, RoomPicture, RoomPictureParams } from "@orb/contracts/imagery";
import { DEFAULT_ACTION_MODE, generateImageActionArgsSchema, promptTemplateModeSchema } from "@orb/contracts/imagery";
import type { ChatToolExecutionData, ToolHandlerResult } from "@orb/contracts/tool-use";
import { DomainOperationError } from "@orb/kit/errors";
import type { ResolveHostPrincipalOp } from "#src/ports/assets.ts";
import type { SignalledToolHandlerDefinition } from "#src/ports/tool-use.needs.ts";
import type { ImageryService } from "../contract/service.ts";
import { IMAGERY_GENERATE_IMAGE_TOOL_DESCRIPTION, IMAGERY_GENERATE_IMAGE_TOOL_NAME } from "../substrate/index.ts";

/** The model-facing tool args — the projectable subset of the action-arm vocabulary (see the file header). */
const generateImageToolArgsSchema = generateImageActionArgsSchema.options[1]
  .omit({ quiet: true, subjectCharacterId: true, useAvatarReference: true })
  .extend({ mode: promptTemplateModeSchema.default(DEFAULT_ACTION_MODE) });

interface ImageryToolDeps {
  readonly generatePicture: ImageryService["generatePicture"];
  /** The row-derived Principal of a member who started a turn (`createHostPrincipalResolver`); it stamps no role. */
  readonly resolvePrincipal: ResolveHostPrincipalOp;
}

type ImageryToolDefinition<A = unknown> = SignalledToolHandlerDefinition<A, AbortSignal>;

/** The sanctioned erasure (buddy's precedent): a typed def is unassignable to `ImageryToolDefinition<unknown>`
 *  (handler contravariance), so mint with its own `A` and widen here for the array; `register<A>` re-narrows. */
function imageryTool<A>(def: ImageryToolDefinition<A>): ImageryToolDefinition {
  return def as ImageryToolDefinition;
}

type ToolPictureParams = RoomPictureParams & { readonly signal: AbortSignal };

// A refusal the room ruled, such as the host's member-pictures switch, is a legality result the model narrates; its
// code tells the model why. Anything else is a fault and propagates. A picture joins the turn's reply only through
// `attachReplyPictures`, which takes the room picture's host-owned ids and nothing the model wrote. A generation that
// writes no reply has no sink, so the tool refuses before the picture is paid for.
const NO_REPLY_REFUSAL = "imagery_no_reply: this generation writes no reply to attach a picture to";

async function makePicture(
  deps: ImageryToolDeps,
  params: ToolPictureParams,
  exec: Pick<ChatToolExecutionData, "attachReplyPictures">,
): Promise<ToolHandlerResult> {
  const { attachReplyPictures } = exec;
  if (attachReplyPictures === null) {
    return { ok: false, error: NO_REPLY_REFUSAL };
  }
  let picture: RoomPicture;
  try {
    picture = await deps.generatePicture(params);
  } catch (err) {
    if (err instanceof DomainOperationError) {
      return { ok: false, error: `${err.code}: ${err.message}` };
    }
    throw err;
  }
  attachReplyPictures(picture.images.map((img) => img.assetId));
  const value: GenerateImageToolResult = {
    assetIds: picture.images.map((img) => img.assetId),
    reused: picture.reused,
    warnings: picture.warnings,
  };
  return { ok: true, value };
}

export function imageryToolDefinitions(deps: ImageryToolDeps): readonly ImageryToolDefinition[] {
  return [
    imageryTool({
      name: IMAGERY_GENERATE_IMAGE_TOOL_NAME,
      // PROSE-1 slot: `imagery.tool.generateImageDescription`, resolved to its shipped default at
      // module load (no user in scope at compose registration — the `RPG_BASELINE_TOOL_DESCRIPTIONS` posture).
      description: IMAGERY_GENERATE_IMAGE_TOOL_DESCRIPTION,
      argsSchema: generateImageToolArgsSchema,
      capability: null,
      source: "builtin",
      handler: async (args, exec): Promise<ToolHandlerResult> => {
        const p = generateImageActionArgsSchema.parse(args);
        const starter = exec.triggeredBy === exec.principal.userId ? exec.principal : await deps.resolvePrincipal(exec.triggeredBy);
        const params: ToolPictureParams = {
          caller: starter,
          room: true,
          signal: exec.signal,
          chatId: exec.chatId,
          automationDepth: exec.automationDepth,
          ...(p.mode === "free" ? { mode: p.mode, prompt: p.prompt } : { mode: p.mode, ...(p.prompt !== undefined ? { prompt: p.prompt } : {}) }),
          ...(args.negative !== undefined ? { negative: args.negative } : {}),
          n: args.n,
          ...(args.size !== undefined ? { size: args.size } : {}),
          reuse: args.reuse,
        };
        return makePicture(deps, params, exec);
      },
    }),
  ];
}
