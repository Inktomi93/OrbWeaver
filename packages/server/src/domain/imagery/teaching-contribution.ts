// domain/imagery — the D145 teaching root slot: the per-turn attach of the model's `generate_image` tool. A builtin
// is never direct-drivable (`domain/tool-use/substrate/reachability.ts`), so this domain's own contribution is the
// one seam that offers it to a turn. It attaches only while the room's host has turned the model-pictures toggle on
// (`TeachingKnobs.modelPictures`), because every call spends the host's image connection, and only on a turn that
// writes a reply, because the pictures join the reply: the composer fill gets no tool. Authority runs at execute:
// the tool asks chat's room seat check as the human who started the turn (D298).
//
// No injection: the tool's description rides its wire declaration, the tool-use contribution's posture.

import type { TeachingCollection, TeachingContext, TeachingContribution } from "#src/ports/chat.needs.ts";
import { IMAGERY_GENERATE_IMAGE_TOOL_NAME } from "./substrate/index.ts";

/** Fold position: after automation's guidance (50), before the host's plugin tools (100). It emits no injection, so
 *  the value orders only the attach union. */
const IMAGE_TOOL_ATTACH_ORDER = 70;

const OFF: TeachingCollection = { injections: [], toolNames: [] };
const ON: TeachingCollection = { injections: [], toolNames: [IMAGERY_GENERATE_IMAGE_TOOL_NAME] };

export function createImageryTeachingContributions(): readonly TeachingContribution[] {
  return [
    {
      order: IMAGE_TOOL_ATTACH_ORDER,
      collect: (tctx: TeachingContext): Promise<TeachingCollection> => Promise.resolve(tctx.knobs.modelPictures && tctx.writesReply ? ON : OFF),
    },
  ];
}
