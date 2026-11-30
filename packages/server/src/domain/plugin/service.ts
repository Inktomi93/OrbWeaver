// domain/plugin — COMPOSITION ROOT. Wires the verbs over the injected `PluginContext` + the ONE resident-
// instance registry the lifecycle shares (activate adds, deactivate/uninstall removes). ZERO logic: it builds
// the activation factories once (so every verb drives the SAME registry) and assembles the `PluginService`
// (typed return → a missing/renamed verb fails `tsc`). The context (db + injected clock/id seams + the CAS
// ops + the `PluginHostPort` runtime + the `PluginHostOps` op bundle + the belts) is built at the entry
// composition root and passed in — plugin sideways-imports nothing. Every PER-ROW management verb's authority
// is the owner-scoped row load, not a role gate (D147 clause (a)). The exception is the DISTRIBUTION trio (`installForAllUsers`/`uninstallForAllUsers`/
// `listDistributedPlugins`, D147 clause (d)), whose question is
// global — "may this caller publish to the deployment" — and whose gate therefore arrives in a SEPARATE
// `PluginDistributionDeps` parameter rather than in the context every verb shares.

import type { DbAssemblyInput } from "@orb/db/wiring";
import { createActivate } from "./activation/activate.ts";
import { createCrashPolicy } from "./activation/crash-policy.ts";
import { createDeactivate } from "./activation/deactivate.ts";
import { createStopRuntime } from "./activation/stop-runtime.ts";
import { createConsentPrompt } from "./consent/consent-prompt.ts";
import { createPluginContext } from "./context.ts";
import type { PluginConsentPrompt, PluginInvocationWork, PluginLifecycleLanes } from "./contract/ops.ts";
import type {
  OwnedPluginService,
  PluginContext,
  PluginDistributionDeps,
  PluginFailedActivationLogs,
  PluginProviderLifecycle,
  PluginRegistry,
  PluginService,
} from "./contract/service.ts";
import { createPluginInvocationWork } from "./substrate/invocation-work.ts";
import { createPluginLifecycleLanes } from "./substrate/lifecycle-lanes.ts";
import { createApplyDistributedPlugins } from "./verbs/apply-distributed-plugins.ts";
import { createExportBundle, createGetBundle, createGetBundleBySlug, createInstallOrUpgrade } from "./verbs/bundle-files.ts";
import { createCheckForUpdates } from "./verbs/check-for-updates.ts";
import { createGetFrameAsset } from "./verbs/get-frame-asset.ts";
import { createGetFrameBody } from "./verbs/get-frame-body.ts";
import { createGetPluginLog } from "./verbs/get-plugin-log.ts";
import { createGetSurfaceState } from "./verbs/get-surface-state.ts";
import { createGetUiBundle } from "./verbs/get-ui-bundle.ts";
import { createGitSource } from "./verbs/git-source.ts";
import { createInstall } from "./verbs/install.ts";
import { createInstallForAllUsers } from "./verbs/install-for-all-users.ts";
import { createInstallFromUrl } from "./verbs/install-from-url.ts";
import { createInvokeUiAction } from "./verbs/invoke-ui-action.ts";
import { createInvokeUiCommand } from "./verbs/invoke-ui-command.ts";
import { createListBundleAssets } from "./verbs/list-bundle-assets.ts";
import { createListCommands } from "./verbs/list-commands.ts";
import { createListDisplayTransforms } from "./verbs/list-display-transforms.ts";
import { createListDistributedPlugins } from "./verbs/list-distributed-plugins.ts";
import { createListMacros } from "./verbs/list-macros.ts";
import { createListPlugins } from "./verbs/list-plugins.ts";
import { createListSurfaces } from "./verbs/list-surfaces.ts";
import { createPreviewFromUrl } from "./verbs/preview-from-url.ts";
import { createPreviewStoredUpgrade } from "./verbs/preview-stored-upgrade.ts";
import { createReportUiCrash } from "./verbs/report-ui-crash.ts";
import { createReviewBundle } from "./verbs/review-bundle.ts";
import { createRunSnippet } from "./verbs/run-snippet.ts";
import { createSetEnabled } from "./verbs/set-enabled.ts";
import { createSetGrant } from "./verbs/set-grant.ts";
import { createTransformForDisplay } from "./verbs/transform-for-display.ts";
import { createGetLogBySlug, createTrialRun } from "./verbs/trial-run.ts";
import { createUiHostCall } from "./verbs/ui-host-call.ts";
import { createUninstall } from "./verbs/uninstall.ts";
import { createUninstallForAllUsers } from "./verbs/uninstall-for-all-users.ts";
import { createUpgrade } from "./verbs/upgrade.ts";
import { createUpgradeFromShowcase } from "./verbs/upgrade-from-showcase.ts";
import { createUpgradeFromStoredUrl } from "./verbs/upgrade-from-stored-url.ts";

/** `distribution` is a SEPARATE parameter, never folded into {@link PluginContext} (D147 clause (a)): the
 *  per-row verbs must keep having no privilege seam at all, and the two admin distribution verbs must have
 *  exactly one. Required rather than optional, so every composition root — production and test — is forced to
 *  state how the admin gate and the recipient list resolve there; an optional bundle would let a caller build
 *  a service whose admin verbs silently do not exist. */
export function createPluginService(
  input: DbAssemblyInput<PluginContext>,
  distribution: PluginDistributionDeps,
  providers: PluginProviderLifecycle,
): OwnedPluginService {
  const ctx: PluginContext = createPluginContext(input);
  // The ONE resident-instance registry (ASSUMES single-replica — the automation enabled-index precedent). Built
  // here so activate/deactivate + getLog share the same live map.
  const registry: PluginRegistry = new Map();
  const failedActivationLogs: PluginFailedActivationLogs = new Map();
  const lifetime = new AsyncDisposableStack();
  lifetime.defer(createStopRuntime(ctx, registry));
  // biome-ignore lint/nursery/useDisposables: the service joins management callers before closing their publisher.
  const consentPrompt: PluginConsentPrompt = lifetime.use(createConsentPrompt(ctx));
  // biome-ignore lint/nursery/useDisposables: lifetime adopts this resource for the returned owner; local using would close it before callers can use the graph.
  const lanes: PluginLifecycleLanes = lifetime.use(createPluginLifecycleLanes());
  // biome-ignore lint/nursery/useDisposables: lifetime adopts this resource for the returned owner; local using would close it before callers can use the graph.
  const invocations: Pick<PluginInvocationWork, "run"> = lifetime.use(createPluginInvocationWork());
  const deactivate = createDeactivate(ctx, registry, providers);
  // The crash policy drives the resident-tool invoke loop inside activation: a handler throw bumps the
  // counter (auto-disable + owner-notify at the threshold), a clean run resets it.
  const crashPolicy = createCrashPolicy(ctx, deactivate, lanes);
  const activate = createActivate({ ...ctx, invocations }, { registry, failedActivationLogs }, crashPolicy, providers);
  // The fan-out verbs drive the REAL per-user verbs (the `ActivationDeps` verb-to-verb precedent), so a
  // distributed copy is never a second install path: same trust edge, same consent posture, same owner-scoped
  // uninstall — only the CALLER differs, and it is always the recipient themselves.
  const install = createInstall(ctx);
  // Hoisted (was inline) so the URL-install/upgrade verbs can DELEGATE to it — the verb-to-verb precedent: a
  // URL install/upgrade is the SAME funnel + consent + owner-scoped upgrade a file one is, only the byte source
  // differs (a fetch through the egress guard). No second install path, no second consent story.
  const rawUpgrade = createUpgrade(ctx, { activate, deactivate }, consentPrompt);
  const upgrade: PluginService["upgrade"] = (params) => lanes.run(params.pluginId, () => rawUpgrade(params));
  const rawSetGrant = createSetGrant(ctx, { activate, deactivate }, consentPrompt);
  const setGrant: PluginService["setGrant"] = (params) => lanes.run(params.pluginId, () => rawSetGrant(params));
  const rawSetEnabled = createSetEnabled(ctx, { activate, deactivate });
  const setEnabled: PluginService["setEnabled"] = (params) => lanes.run(params.pluginId, () => rawSetEnabled(params));
  const rawUninstall = createUninstall(ctx, { deactivate }, consentPrompt, failedActivationLogs);
  const uninstall: PluginService["uninstall"] = (params) => lanes.run(params.pluginId, () => rawUninstall(params));
  const fanout = { ...distribution, install, setGrant };
  const gitSource = createGitSource(ctx, { install, upgrade });
  const getLog = createGetPluginLog(ctx, registry, failedActivationLogs);
  return {
    [Symbol.asyncDispose]: (): Promise<void> => lifetime.disposeAsync(),
    install,
    upgrade,
    ...gitSource,
    // U8 seam 15 — the URL-install/update funnel. `previewFromUrl` returns the consent manifest plus exact-byte
    // identity; `installFromUrl` requires that identity, re-fetch through the egress guard, and
    // delegate only after it matches. Upgrade keeps the reach-widening→disabled wall.
    previewFromUrl: createPreviewFromUrl(ctx),
    installFromUrl: createInstallFromUrl(ctx, { install }),
    // U8 2b — the auto update-check returns exact-byte identity for the true one-click upgrade (re-paste-free,
    // from the STORED sourceUrl). Both ride `ctx.fetchBundle`; the upgrade delegates only after an identity
    // match, keeping the re-consent wall.
    checkForUpdates: createCheckForUpdates(ctx),
    upgradeFromStoredUrl: createUpgradeFromStoredUrl(ctx, { upgrade }),
    // The review step before either stored-source upgrade: it shows what the next version changes and returns
    // the identity that upgrade must echo.
    previewStoredUpgrade: createPreviewStoredUpgrade(ctx),
    // …and its SEEDED-EXAMPLE twin: the same one-click, sourced from the bundle this build ships
    // (`ctx.showcase`) instead of a remembered URL, so a DIVERGED showcase install — the one the boot
    // auto-upgrade deliberately leaves alone — has a way for its owner to take a newer bundle on purpose.
    // Same `upgrade` delegate, so the consent wall is one story, not two.
    upgradeFromShowcase: createUpgradeFromShowcase(ctx, { upgrade }),
    setGrant,
    setEnabled,
    uninstall,
    list: createListPlugins(ctx),
    installForAllUsers: createInstallForAllUsers(ctx, fanout),
    uninstallForAllUsers: createUninstallForAllUsers(ctx, { ...distribution, uninstall }),
    listDistributedPlugins: createListDistributedPlugins(ctx, distribution),
    applyDistributedPlugins: createApplyDistributedPlugins(ctx, fanout),
    getLog,
    runSnippet: createRunSnippet(ctx),
    // The UI-surface read side: listSurfaces + invokeUiAction drive the SAME resident
    // registry the lifecycle owns; getSurfaceState reads the shared surface-state plane off the context.
    listSurfaces: createListSurfaces(ctx, registry),
    getSurfaceState: createGetSurfaceState(ctx),
    // The bundle-shipped image map the renderer resolves a node's `ui/assets/` path through.
    listBundleAssets: createListBundleAssets(ctx),
    // U7 — the frame doorway's ONE read. Same registry, same owner-scoped gate, plus a per-call re-check of the
    // row's live `ui.frame` grant (a resident instance outlives a re-grant).
    getFrameBody: createGetFrameBody(ctx, registry),
    getFrameAsset: createGetFrameAsset(ctx, registry),
    invokeUiAction: createInvokeUiAction(ctx, registry),
    // TIER C (U4). `uiHostCall` needs NO registry — it re-gates and calls the bridge directly, so a proxied read
    // works whether or not the plugin's server guest happens to be mid-invocation. `reportUiCrash` closes over
    // the SAME `crashPolicy` the resident invoke loop drives, which is what makes a client-side death and a
    // server-side throw one counter rather than two.
    uiHostCall: createUiHostCall(ctx),
    getUiBundle: createGetUiBundle(ctx),
    // A buddy fork's two doors (D365): the owned bundle it imports, and the same install or upgrade funnel for what
    // the user installs from a session.
    getBundle: createGetBundle(ctx),
    getBundleBySlug: createGetBundleBySlug(ctx),
    // …the stored zip its owner shares through any install source or the distribution (D147, D280).
    exportBundle: createExportBundle(ctx),
    installOrUpgrade: createInstallOrUpgrade({ ctx, install, upgrade, setGrant }),
    reviewBundle: createReviewBundle(ctx),
    // …and a buddy's dev run and its plugin-log read (D364).
    trialRun: createTrialRun(ctx),
    getLogBySlug: createGetLogBySlug(ctx, getLog),
    reportUiCrash: createReportUiCrash(ctx, crashPolicy),
    // …and the U5 COMMAND pair (§4.5), the same two shapes over the same registry: an owner-scoped list the
    // `/plugin` dispatcher + the command palette both read, and a crash-policy'd round-trip that returns the
    // drained UI outcome.
    listCommands: createListCommands(ctx, registry),
    listMacros: createListMacros(ctx, registry),
    invokeUiCommand: createInvokeUiCommand(ctx, registry),
    // The DISPLAY-transform read side (U6, seam 14) — the same resident registry, the same owner-scoped read.
    listDisplayTransforms: createListDisplayTransforms(ctx, registry),
    transformForDisplay: createTransformForDisplay(ctx, registry),
  };
}
