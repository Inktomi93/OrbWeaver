// verb: reviewBundle — bundle bytes as the install funnel reads them, and what they would widen on the caller's row with
// the same slug. It writes nothing. The buddy's approval screen renders from it (D364), so the reach it shows is the
// funnel's parse and `manifestWidening`, the rule `upgrade` itself applies, never a summary of the bytes.
//
// OWNER-SCOPED like every management verb (D147): the row is found by the caller's own slug, so another user's install
// of the same slug is never read.

import type { PluginBundleReview } from "@orb/contracts/plugin";
import type { ReviewBundleParams } from "../contract/params.ts";
import type { PluginContext, PluginService } from "../contract/service.ts";
import { getByOwnerSlug, toPluginView } from "../persistence/plugins.ts";
import { manifestWidening } from "../substrate/grants.ts";
import { parseBundle } from "../substrate/manifest.ts";

export function createReviewBundle(ctx: PluginContext): PluginService["reviewBundle"] {
  return async ({ caller, bundle }: ReviewBundleParams): Promise<PluginBundleReview> => {
    const { manifest } = parseBundle(bundle);
    const existing = await getByOwnerSlug(ctx.db, caller.userId, manifest.id);
    if (existing === undefined) {
      return { manifest, installed: null, widening: null };
    }
    return { manifest, installed: toPluginView(existing, ctx.showcase.slugs), widening: manifestWidening(existing, manifest) };
  };
}
