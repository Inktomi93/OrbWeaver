import type { AssetId, Handle, PluginId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { handleSchema } from "../identity/index.ts";
import type { ProviderId } from "../inference/provider-id.ts";
import { providerIdSchema } from "../inference/provider-id.ts";
import type { PluginLogLevel } from "./host-v1.ts";
import { PLUGIN_LOG_LEVELS } from "./host-v1.ts";
import { PLUGIN_ORIGINS, PLUGIN_STATUSES } from "./lifecycle.ts";
import type { PluginCapability, PluginManifest, PluginSlug } from "./manifest.ts";
import { PLUGIN_CAPABILITIES, pluginBuiltAgainstSchema, pluginManifestSchema, pluginNetHostSchema, pluginSlugSchema } from "./manifest.ts";
import type { PluginSurfaceRegistrationMeta } from "./ui.ts";
import { pluginSurfaceRegistrationMetaSchema } from "./ui.ts";

// Origin records installed bytes; update source names who can provide the next version.
const PLUGIN_UPDATE_SOURCES = ["url", "git", "showcase"] as const;

const pluginIdSchema = typeIdSchema(ID_PREFIX.plugin);
const capabilityListSchema = z.array(z.enum(PLUGIN_CAPABILITIES)).readonly();
const providerIdListSchema = z.array(providerIdSchema).readonly();

/** What a replacement manifest reaches that the owner has not consented to, field by field. Each key is a manifest
 *  field whose reach activation reads: an upgrade with any non-empty member lands disabled for re-consent.
 *  `capabilities` is judged against the prior grant; the other members against the prior manifest. */
export interface PluginReachWidening {
  readonly capabilities: readonly PluginCapability[];
  readonly netHosts: readonly string[];
  /** Provider ids the prior manifest did not declare with the same definition, in the replacement's order. */
  readonly providerIds: readonly ProviderId[];
  /** The part of {@link providerIds} the prior manifest declared under another definition: a redefined provider, as against a new one. */
  readonly changedProviderIds: readonly ProviderId[];
  /** The replacement turns on delivery of automation-caused events, which the prior manifest left off. */
  readonly matchAutomationEvents: boolean;
}

/** One declared provider as a consent surface names it: the id and the label the owner reads. The full definition stays server-side. */
export const pluginProviderViewSchema = z.strictObject({
  id: providerIdSchema,
  label: z.string(),
  /** The host of the provider's fixed endpoint: where a connection made on it sends its prompts and key. Null when the connection supplies the endpoint. */
  host: z.string().nullable(),
});
export type PluginProviderView = z.output<typeof pluginProviderViewSchema>;

/** Owner-facing management data keeps the declared ask separate from the consented grant. */
export const pluginViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.plugin),
  slug: z.string(),
  name: z.string(),
  version: z.string(),
  status: z.enum(PLUGIN_STATUSES),
  origin: z.enum(PLUGIN_ORIGINS),
  sourceUrl: z.url().nullable(),
  sourceCommit: z.string().nullable(),
  updateSource: z.enum(PLUGIN_UPDATE_SOURCES).nullable(),
  grantedCapabilities: capabilityListSchema,
  declaredCapabilities: capabilityListSchema,
  netHosts: z.array(pluginNetHostSchema).readonly().nullable(),
  reconsentPending: z.boolean(),
  widenedNetHosts: z.array(pluginNetHostSchema).readonly(),
  /** The declared providers a consent card names. */
  providers: z.array(pluginProviderViewSchema).readonly(),
  /** The manifest opts its event handlers into automation-caused facts. */
  matchAutomationEvents: z.boolean(),
  /** The provider ids and the automation opt-in a pending re-consent added, recorded as `widenedNetHosts` is. */
  widenedProviderIds: providerIdListSchema,
  /** The part of `widenedProviderIds` that redefines a provider the owner already saw; the rest are new. Set only by the server's widening check. */
  widenedChangedProviderIds: providerIdListSchema,
  widenedMatchAutomationEvents: z.boolean(),
  builtAgainst: pluginBuiltAgainstSchema.nullable(),
  description: z.string(),
  lastError: z.string().nullable(),
  installedAt: z.number(),
  updatedAt: z.number(),
});
export type PluginView = z.output<typeof pluginViewSchema>;

const pluginReachWideningSchema = z.strictObject({
  capabilities: z.array(z.enum(PLUGIN_CAPABILITIES)).readonly(),
  netHosts: z.array(z.string()).readonly(),
  providerIds: providerIdListSchema,
  changedProviderIds: providerIdListSchema,
  matchAutomationEvents: z.boolean(),
}) satisfies z.ZodType<PluginReachWidening>;

/** Bundle bytes as the install funnel reads them, beside the caller's row they would update. The buddy's approval
 *  screen renders from this, so what it shows is the funnel's own parse and the upgrade's own widening rule. */
export interface PluginBundleReview {
  readonly manifest: PluginManifest;
  /** The caller's row with the manifest's slug, or `null` when the bytes would install a new plugin. */
  readonly installed: PluginView | null;
  /** What the bytes reach that the installed row's owner never consented to; `null` for a new plugin. */
  readonly widening: PluginReachWidening | null;
}

export const pluginBundleReviewSchema = z.strictObject({
  manifest: pluginManifestSchema,
  installed: pluginViewSchema.nullable(),
  widening: pluginReachWideningSchema.nullable(),
}) satisfies z.ZodType<PluginBundleReview>;

/** One registered UI surface as the CALLER's client renders it (`listSurfaces`): the
 *  serializable registration meta (id/anchor/title/tier/spec — the `onAction` handle stays server-side) plus the
 *  `pluginId` it belongs to (the client joins to the plugin's own name/glyph for the labeled shell). */
export interface PluginSurfaceView extends PluginSurfaceRegistrationMeta {
  readonly pluginId: PluginId;
  /** A `tool-card` surface's MODEL-VISIBLE tool name — `pluginToolWireName(row.slug, meta.toolName)`, derived
   *  HERE because the slug is the installing row's and the client has no business re-spelling the namespacing
   *  rule. Present exactly when `anchor === "tool-card"` (the meta biconditional):
   *  it is what the first-party `pluginToolRenderer` matches a persisted `ToolCallRecord.name` against. */
  readonly toolWireName?: string;
}

// `safeExtend` keeps the registration meta's per-anchor refinements; `.extend` refuses a refined schema.
export const pluginSurfaceViewSchema = pluginSurfaceRegistrationMetaSchema
  .safeExtend({ pluginId: pluginIdSchema, toolWireName: z.string().exactOptional() })
  .strict() satisfies z.ZodType<PluginSurfaceView>;

/** A surface's published state (`getSurfaceState`): the whole JSON map the renderer
 *  resolves `{ $state: "path" }` bindings against. `null` from the verb when nothing has been published yet. */
export type PluginSurfaceState = Record<string, unknown>;

/** The map is the guest's own published JSON, open by design; only its top-level shape is checked. */
export const pluginSurfaceStateSchema = z.record(z.string(), z.unknown()) satisfies z.ZodType<PluginSurfaceState>;

/** ONE bundle-shipped image's path → CAS id (`listBundleAssets`). The renderer turns a node's
 *  `bundleAsset: "ui/assets/happy.png"` into this `assetId` and then resolves it through the SAME owner-scoped
 *  `assets.resolveBlobRefs` every declared `assetId` rides — so the bundle arm adds a NAME lookup and no new
 *  trust: an id that is not the viewer's still yields no ref and paints the placeholder.
 *
 *  The ids are safe to project precisely because the read they come from is the owner-scoped `plugins` row
 *  load: a foreign plugin is leak-free NOT_FOUND, never someone else's map. */
export interface PluginBundleAssetView {
  /** The zip entry path, verbatim (`ui/assets/<name>`) — what a node names. */
  readonly path: string;
  readonly assetId: AssetId;
}

export const pluginBundleAssetViewSchema = z.strictObject({
  path: z.string(),
  assetId: typeIdSchema(ID_PREFIX.asset),
}) satisfies z.ZodType<PluginBundleAssetView>;

/** One registered DISPLAY transform as the caller's client sees it (`listDisplayTransforms`). Deliberately NOT the handler and NOT the apply: this projection exists so a viewer's client can
 *  answer ONE question — "does anything transform my rows?" — and skip every per-row round-trip when the answer
 *  is no (the byte-identity-when-off law, applied to a per-row cost). `name` is the plugin's own label for it,
 *  carried so a diagnostic surface can say WHICH transform is annotating a row. */
export interface PluginDisplayTransformView {
  readonly pluginId: PluginId;
  readonly name: string;
}

export const pluginDisplayTransformViewSchema = z.strictObject({ pluginId: pluginIdSchema, name: z.string() }) satisfies z.ZodType<PluginDisplayTransformView>;

/** One published plugin as the DISTRIBUTE surface sees it (D147 clause (d)) — the `admin_distributed_plugins`
 *  row projected. It describes the deployment's POLICY, never anyone's install: no status, no grant, no
 *  crash counter, because the record is a bundle the server publishes and every actual copy is an ordinary
 *  per-owner `plugins` row with its own lifecycle. */
export interface DistributedPluginView {
  readonly slug: string;
  readonly name: string;
  readonly version: string;
  /** The handle of the admin who published (or last re-published) it. A deleted admin's distribution is deleted with them, so it always names a live account. */
  readonly distributedBy: string;
  readonly distributedAt: number;
  readonly updatedAt: number;
}

export const distributedPluginViewSchema = z.strictObject({
  slug: z.string(),
  name: z.string(),
  version: z.string(),
  distributedBy: z.string(),
  distributedAt: z.number(),
  updatedAt: z.number(),
}) satisfies z.ZodType<DistributedPluginView>;

/** Why one recipient was passed over by a fan-out. The ONE home for this axis — the client's admin
 *  surface renders each arm's sentence off it, so a new arm fails `tsc` at the renderer rather than
 *  degrading into an unexplained number.
 *  - `already-installed` (install fan-out): the user already holds this slug, at any version. Their row is
 *    theirs — a distribution never overwrites an install a person already made.
 *  - `version-diverged` (uninstall fan-out): the user's row is at a different version than the distributed
 *    one, so they have taken the plugin over and an admin withdrawal must not delete their choice. */
export const PLUGIN_FANOUT_SKIP_REASONS = ["already-installed", "version-diverged"] as const;
type PluginFanoutSkipReason = (typeof PLUGIN_FANOUT_SKIP_REASONS)[number];

/** One passed-over recipient, named by handle because the only reader is a human admin deciding whether to chase it up. */
export interface PluginFanoutSkip {
  readonly userHandle: Handle;
  readonly reason: PluginFanoutSkipReason;
}

/** The outcome of an admin fan-out. `applied` counts the recipients the real verb ran for; `skipped` names
 *  every recipient it did NOT — reported rather than swallowed, because "one user still has this plugin" is
 *  precisely the fact an admin who just withdrew it needs, and a bare count would hide whose. */
export interface PluginFanoutResult {
  readonly slug: PluginSlug;
  readonly name: string;
  readonly version: string;
  readonly applied: number;
  readonly skipped: readonly PluginFanoutSkip[];
}

export const pluginFanoutResultSchema = z.strictObject({
  slug: pluginSlugSchema,
  name: z.string(),
  version: z.string(),
  applied: z.int().nonnegative(),
  skipped: z.array(z.strictObject({ userHandle: handleSchema, reason: z.enum(PLUGIN_FANOUT_SKIP_REASONS) })).readonly(),
}) satisfies z.ZodType<PluginFanoutResult>;

/** One line of a plugin's host.log ring — the rate-limited, ring-buffered log surface the owner reads
 *  via `getPluginLog`. `at` is the injected-clock stamp; `level` mirrors the `host.log.{info,warn,error}` arm. */
export interface PluginLogView {
  readonly level: PluginLogLevel;
  readonly message: string;
  readonly at: number;
}

export const pluginLogViewSchema = z.strictObject({ level: z.enum(PLUGIN_LOG_LEVELS), message: z.string(), at: z.number() }) satisfies z.ZodType<PluginLogView>;
