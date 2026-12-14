// verb: upgradeFromStoredUrl — the TRUE one-click upgrade (U8 2b). Re-fetch the bundle
// from the URL the plugin was INSTALLED from (`plugins.source_url`, remembered by the `url`-origin install) and
// run it through the EXISTING `upgrade` verb — so the re-consent wall applies UNCHANGED: `upgrade` lands the
// row DISABLED pending re-consent whenever the new bundle WIDENS reach (a capability the prior grant never
// confirmed, OR a `netHosts` entry the prior manifest never declared), and carries a strict NARROWING forward
// silently. There is NO silent auto-update: the fetch is re-paste-free (the URL is remembered, not re-typed),
// but the ACT is still an explicit one-click upgrade, and a widening one comes back disabled for the owner to
// answer. The URL is the STORED one, never a caller echo.
//
// OWNER-SCOPED PRE-CHECK BEFORE ANY FETCH — the security ordering the cross-tenant sweep probes, the
// ordering of every URL verb. The owned row is loaded first (`getById(ctx.db, caller.userId, pluginId)`); a foreign/missing
// id is a leak-free `PluginNotFoundError` (NOT_FOUND) thrown BEFORE `ctx.fetchBundle` ever runs, so a stranger
// holding another user's real pluginId can never make the server fetch that user's remembered URL on their
// behalf. Only a `url`-origin row has a bundle URL: a file (`upload`) install has none, and a `git` row's
// `source_url` names a repository, which this door would fetch as a zip and then rewrite as a URL row with no
// commit. Both are a typed `PluginNoSourceUrlError` (BAD_REQUEST), thrown AFTER the owner load and BEFORE any
// fetch; a git row upgrades through `upgradeFromStoredGit`. `upgrade` re-loads + re-checks
// ownership/slug/downgrade itself (TOCTOU + defense in depth).

import { PluginBundlePreviewStaleError, PluginNoSourceUrlError, PluginNotFoundError } from "../contract/errors.ts";
import type { UpgradeFromStoredUrlParams } from "../contract/params.ts";
import type { PluginContext, PluginService } from "../contract/service.ts";
import { getById } from "../persistence/plugins.ts";
import { hashPluginBundle } from "../substrate/manifest.ts";

export function createUpgradeFromStoredUrl(ctx: PluginContext, deps: { readonly upgrade: PluginService["upgrade"] }): PluginService["upgradeFromStoredUrl"] {
  return async ({ caller, pluginId, expectedBundleHash, signal }: UpgradeFromStoredUrlParams) => {
    const existing = await getById(ctx.db, caller.userId, pluginId);
    if (existing === undefined) {
      throw new PluginNotFoundError(pluginId);
    }
    if (existing.origin !== "url" || existing.sourceUrl === null) {
      throw new PluginNoSourceUrlError(pluginId);
    }
    const bundle = await ctx.fetchBundle(existing.sourceUrl, signal);
    if (hashPluginBundle(bundle) !== expectedBundleHash) {
      throw new PluginBundlePreviewStaleError();
    }
    return deps.upgrade({ caller, pluginId, bundle, source: { origin: "url", sourceUrl: existing.sourceUrl, sourceCommit: null } });
  };
}
