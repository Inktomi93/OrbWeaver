// verbs: getBundle, getBundleBySlug and installOrUpgrade — the plugin doors a buddy fork uses (D365). getBundle and
// getBundleBySlug hand out an owned install's stored entries; installOrUpgrade installs a bundle the user approved on
// the buddy's host-rendered approval screen.
//
// OWNER-SCOPED, like every management verb (D147): getBundle loads the row through `getById(ctx.db, caller.userId, …)`
// and getBundleBySlug through `getByOwnerSlug`, before the CAS read, which is owner-gated again, so a stranger's id, an
// admin's and a co-member's all answer the same leak-free NOT_FOUND, and another user's slug reads as none held.
//
// installOrUpgrade adds no consent path of its own. It picks the caller's row by manifest slug and runs the same verbs
// the shipped review runs, with the same approve-all answer: a new plugin is `install` with the whole declared grant,
// landing off as the install card's does; an update is `upgrade`, and when that upgrade widens reach, the approval
// answers the re-consent through `setGrant` with exactly the reach the bundle declares, as the row's re-consent notice
// does. The approval screen showed that reach from these same bytes, so the user approved what is granted here.

import { PluginNotFoundError } from "../contract/errors.ts";
import type { GetBundleBySlugParams, GetBundleParams, InstallOrUpgradeParams } from "../contract/params.ts";
import type { PluginContext, PluginService } from "../contract/service.ts";
import { getById, getByOwnerSlug } from "../persistence/plugins.ts";
import { bundleEntries, parseBundle } from "../substrate/manifest.ts";

export function createGetBundle(ctx: PluginContext): PluginService["getBundle"] {
  return async ({ caller, pluginId }: GetBundleParams) => {
    const existing = await getById(ctx.db, caller.userId, pluginId);
    if (existing === undefined) {
      throw new PluginNotFoundError(pluginId);
    }
    const { bytes } = await ctx.assets.readBytes(caller, existing.bundleAssetId);
    return { pluginId: existing.id, slug: existing.slug, version: existing.version, files: bundleEntries(bytes) };
  };
}

export function createGetBundleBySlug(ctx: PluginContext): PluginService["getBundleBySlug"] {
  return async ({ caller, slug }: GetBundleBySlugParams) => {
    const existing = await getByOwnerSlug(ctx.db, caller.userId, slug);
    if (existing === undefined) {
      return null;
    }
    const { bytes } = await ctx.assets.readBytes(caller, existing.bundleAssetId);
    return { pluginId: existing.id, slug: existing.slug, version: existing.version, files: bundleEntries(bytes) };
  };
}

export function createInstallOrUpgrade(
  deps: Pick<PluginService, "install" | "upgrade" | "setGrant"> & { readonly ctx: PluginContext },
): PluginService["installOrUpgrade"] {
  return async ({ caller, bundle }: InstallOrUpgradeParams) => {
    const { manifest } = parseBundle(bundle);
    const grant = [...manifest.capabilities];
    const existing = await getByOwnerSlug(deps.ctx.db, caller.userId, manifest.id);
    if (existing === undefined) {
      return await deps.install({ caller, bundle, grant });
    }
    const upgraded = await deps.upgrade({ caller, pluginId: existing.id, bundle });
    if (!upgraded.reconsentPending) {
      return upgraded;
    }
    return await deps.setGrant({
      caller,
      pluginId: existing.id,
      grant,
      acknowledgedNetHosts: [...(manifest.netHosts ?? [])],
      acknowledgedProviderIds: (manifest.providers ?? []).map((provider) => provider.id),
      acknowledgedMatchAutomationEvents: manifest.matchAutomationEvents ?? false,
      // An approved update keeps the plugin as on or off as it was before the update.
      enable: existing.status === "enabled",
    });
  };
}
