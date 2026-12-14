// domain/rpg/verbs/read/get-tracker-view — getTrackerView (D58). The aggregate the takeover
// renders in ONE query. MEMBER-gated (`resolveMember`), then delegates to the SHARED `buildTrackerView`
// projection, injected from the composition root (the same projection the gather's steering reminder
// reads, so the panel and the injection never drift). Resolves `trackersReadOnly` (the CP read-only pill) and hands it to the projection.
//
// THE HIDDEN-SPAN STRIP LIVES HERE, NOT IN THE PROJECTION. `buildTrackerView` is principal-free and is
// ALSO the gather's reminder source, which feeds the MODEL — and the model must read the hidden truth (that is
// the whole deception mechanic). So the belt is a property of THIS READ: a viewer who does not read hidden
// (`viewerReadsHidden` = every present role but the host) gets every free-text plane of the view stripped, the
// host gets canon verbatim through the reveal-eye plane. Same walk the member→host fork runs on the same
// bytes (`substrate/hidden-spans.ts`) — before this, the fork refused to COPY a secret the panel had already
// SHOWN the same human.
//
// NO HISTORY FLOOR HERE, stated so its absence is a decision: the view resolves ONE current state image, not a
// per-turn archive — there is no pre-floor row in it to withhold. `listJournal` is the rpg read that keeps
// per-turn rows, and that is where the D16 floor lands.

import type { RpgTrackerView } from "@orb/contracts/rpg";
import type { buildTrackerView } from "#src/domain/rpg/chat-ops/tracker-view.ts";
import type { ReadGameVerdictParams } from "#src/domain/rpg/contract/params.ts";
import type { RpgContext, RpgService } from "#src/domain/rpg/contract/service.ts";
import { resolveMember } from "#src/domain/rpg/guard.ts";
import { stripHiddenForViewer } from "#src/domain/rpg/substrate/hidden-spans.ts";
import { NEXT_TURN_PREVIEW } from "#src/domain/rpg/substrate/rpg-ops.ts";

/** The `chat-ops/` projection arrives from the composition root: a verb never imports a named subsystem
 *  (`domain-substrate-mediates-subsystems`, at any depth under `verbs/`). */
interface GetTrackerViewDeps {
  readonly buildTrackerView: typeof buildTrackerView;
}

export function createGetTrackerView(ctx: RpgContext, deps: GetTrackerViewDeps): Pick<RpgService, "getTrackerView"> {
  async function getTrackerView(params: ReadGameVerdictParams): Promise<RpgTrackerView> {
    const { game } = await resolveMember(ctx, params.principal, params.chatId);
    const funderUserId = await ctx.resolveRoomFunder(params.chatId);
    const [{ trackersReadOnly }, visibility] = await Promise.all([
      ctx.resolveStateDelivery(params.chatId, funderUserId, NEXT_TURN_PREVIEW, params.signal),
      ctx.resolveViewerVisibility(params.chatId, params.principal.userId),
    ]);
    const view = await deps.buildTrackerView(ctx, game, trackersReadOnly);
    // A `null` visibility cannot happen behind `resolveMember` — and if it ever did, it means "not a present
    // member", so the fail-CLOSED reading is "does not read hidden".
    return stripHiddenForViewer(view, visibility?.readsHidden ?? false);
  }
  return { getTrackerView };
}
