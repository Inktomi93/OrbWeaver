// verbs: getBundle and installOrUpgrade — the two plugin doors a buddy fork uses (D365). getBundle hands out an owned
// install's stored entries; installOrUpgrade takes a bundle the user installs from a buddy session.
//
// OWNER-SCOPED, like every management verb (D147): getBundle loads the row through `getById(ctx.db, caller.userId, …)`
// before the CAS read, which is owner-gated again, so a stranger's id, an admin's and a co-member's all answer the same
// leak-free NOT_FOUND. installOrUpgrade adds no consent path of its own: it picks the caller's row by manifest slug
// and hands the bytes to `install` with an empty grant or to `upgrade`, so the bundle meets the same funnel, the same
// downgrade refusal and the same reach-widening wall as an upload.

import { PluginNotFoundError } from "../contract/errors.ts";
import type { GetBundleParams, InstallOrUpgradeParams } from "../contract/params.ts";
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
    return { slug: existing.slug, version: existing.version, files: bundleEntries(bytes) };
  };
}

export function createInstallOrUpgrade(deps: Pick<PluginService, "install" | "upgrade"> & { readonly ctx: PluginContext }): PluginService["installOrUpgrade"] {
  return async ({ caller, bundle }: InstallOrUpgradeParams) => {
    const { manifest } = parseBundle(bundle);
    const existing = await getByOwnerSlug(deps.ctx.db, caller.userId, manifest.id);
    return existing === undefined ? await deps.install({ caller, bundle, grant: [] }) : await deps.upgrade({ caller, pluginId: existing.id, bundle });
  };
}
