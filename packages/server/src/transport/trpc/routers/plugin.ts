// transport/trpc/routers/plugin — the D46 plugin management surface (docs/law/Tier-4-Transport.md). authed; every
// verb passes the resolved `Principal` as `caller` (the domain is the authoritative gate). `authedProcedure`
// is the RIGHT floor and not a gap: plugins are USER-SCOPED (D147) — anyone installs for themselves and the
// plugin runs under them — so the authority question is "is this row yours", which only the domain can answer
// off the row. An `adminProcedure` on THOSE verbs would be the wrong shape twice over: it would lock every
// user out of their own pane, and it would imply an authority they deliberately do not have (there is no
// admin any-row branch; a foreign pluginId is a leak-free NOT_FOUND). The three DISTRIBUTION verbs at the
// bottom are `adminProcedure` and are not a counter-example: they take no foreign id, publish deployment
// policy rather than touching anyone's row, and mint only disabled zero-grant copies (D147 clause (d)). The
// bundle bytes ride as base64 in the mutation input (a zip is ≤ 1 MiB — `substrate/manifest.ts` re-caps + is
// the untrusted-input boundary); a multipart upload route can supersede this later without a domain change
// (the bundle funnel is source-agnostic). `runSnippet` is the inline mode: the service
// gates the caller's chat authority leak-free (foreign chat ⇒ NOT_FOUND). Event delivery / tool invocation are
// P4b.
//
// The client wave landed: `packages/client/src/features/plugin` is the install/list/grant pane and it calls
// `trpc.plugin.*` for real. `upgrade`/`setGrant`/`setEnabled`/`uninstall` are PROBED by the cross-tenant sweep
// as a stranger holding another user's real pluginId; `install`/`list` are exempt there because neither takes
// a foreign id (install mints the caller's own row, list takes no input at all). The Git
// self-scoped procedures are classified beside them; the stored-Git upgrade is probed like stored-URL.
//
// The UI-surface READ side: `getSurfaceState`/`invokeUiAction` join the PROBED set
// (both take a foreign pluginId; the service gates each on the owner-scoped `getById`); `listSurfaces` is
// exempt like `list` (no input — the caller's own enabled plugins). The room dimension adds an optional `chatId` to the
// first two: a SECOND foreign id on the same procs, gated by a SECOND leak-free check (the service resolves the
// caller's own chat authority and refuses NOT_FOUND on the chat), so their sweep classification is unchanged
// and strictly stronger.
//
// TIER C (U4): `uiHostCall` + `reportUiCrash` also take a foreign pluginId and join the PROBED set. The Tier-C
// `ui.js` BYTES are deliberately NOT a proc — they ride an `entry/http` route so they can be served as inert
// `application/octet-stream` (a tRPC reply is JSON, and a JSON string of guest source is a thing a `<script>`
// tag could never load but also a thing nothing stops the client from `eval`ing; the route's MIME + `nosniff`
// make "this is not script" a property of the response rather than of the caller's discipline).

import { providerIdSchema } from "@orb/contracts/inference";
import type { PluginSurfaceView } from "@orb/contracts/plugin";
import {
  distributedPluginViewSchema,
  NET_HOSTS_MAX,
  PLUGIN_CAPABILITIES,
  PLUGIN_COMMAND_ARG_NAME_RE,
  PLUGIN_COMMAND_ARGS_DECLARED_MAX,
  PLUGIN_COMMAND_ARGS_MAX,
  PLUGIN_COMMAND_NAME_RE,
  PLUGIN_PROVIDERS_MAX,
  PLUGIN_SURFACE_ID_RE,
  PLUGIN_TEXT_MAX_CHARS,
  PLUGIN_UI_HOST_CALL_ARGS_MAX_BYTES,
  pluginBundleAssetViewSchema,
  pluginBundleHashSchema,
  pluginCommandViewSchema,
  pluginComposerDraftSchema,
  pluginDisplayTransformViewSchema,
  pluginFanoutResultSchema,
  pluginIdInputSchema,
  pluginLogInputSchema,
  pluginLogViewSchema,
  pluginMacroViewSchema,
  pluginNetHostSchema,
  pluginSlugSchema,
  pluginSurfaceStateInputSchema,
  pluginSurfaceStateSchema,
  pluginSurfaceViewSchema,
  pluginUiOutcomeSchema,
  pluginViewSchema,
  snippetResultSchema,
} from "@orb/contracts/plugin";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { strictTwin } from "@orb/kit/zod-schema";
import { z } from "zod";
import {
  pluginDisplayTransformResultSchema,
  pluginGitPreviewSchema,
  pluginStoredUpgradePreviewSchema,
  pluginUiHostCallResultSchema,
  pluginUpdateCheckSchema,
  pluginUrlPreviewSchema,
} from "#domain/plugin";
import { adminProcedure, authedProcedure, procedureSignal, t } from "../trpc.ts";

const pluginIdSchema = typeIdSchema(ID_PREFIX.plugin);
// Lax like the chat router's chatId (leak-free gating is the service's `resolveChatAuthority`, not a strict
// TypeID parse that would distinguish malformed-vs-not-found).
const chatIdSchema = typeIdSchema(ID_PREFIX.chat);
// Same laxity, same reason: the display round-trip never READS the row, so a strict TypeID parse would only
// distinguish malformed-from-absent for an id the guest merely sees as its `env`.
const messageIdSchema = typeIdSchema(ID_PREFIX.message);
const grantSchema = z.array(z.enum(PLUGIN_CAPABILITIES));
/** A surface / action id — the plugin-local ident grammar (`host.ui.register`'s id, §4.2). Defense-in-depth at
 *  the wire edge; the verb still resolves the surface/handler's actual existence off the caller's own instance. */
const surfaceIdSchema = z.string().regex(PLUGIN_SURFACE_ID_RE);
/** The action's collected form-field bag — string→string (numberField/toggle/slider serialize to string). */
const uiActionValuesSchema = z.record(z.string(), z.string());
/** A button's `actionId` — a plugin-local action name (NOT an entity id, so a bounded string, never a branded
 *  id). Named so the wire cap has one home; the verb resolves the action's actual existence off the registered
 *  spec (the ui.ts button ident grammar tops out at 64). */
const ACTION_ID_MAX = 64;
const actionIdSchema = z.string().min(1).max(ACTION_ID_MAX);
/** Inline-snippet source cap — a REPL line typed in the box, not a shipped bundle (which rides install). */
const SNIPPET_CODE_MAX = 65_536;
/** `uiHostCall`'s fn-NAME cap. The real gate is membership in `UI_PROXYABLE_HOST_FUNCTIONS` (service-side); this
 *  bounds the string so an unbounded name never reaches a log line or an error message. The longest real member
 *  is `chat.listMessages` (17), so 64 is generous headroom for a future namespace without being a hole. */
const FN_NAME_MAX = 64;
/** `reportUiCrash`'s reason cap — untrusted text from a realm that runs plugin code, landing in an
 *  operator-facing column. The domain re-clamps it (belt + suspenders on an untrusted string). */
const CRASH_REASON_MAX = 500;

/** Decode the base64 bundle payload into the `Uint8Array` the install/upgrade verbs consume. */
function decodeBundle(bundleBase64: string): Uint8Array {
  return new Uint8Array(Buffer.from(bundleBase64, "base64"));
}

/** A plugin-bundle source URL (U8, seam 15). The wire edge bounds it to a well-formed URL
 *  string; the REAL SSRF wall is the server-side egress guard (`safeFetch` ANY_HOST — https-only + private-range
 *  denial + byte cap), never this parse. The length cap keeps an unbounded string out of the log/error path. */
const URL_MAX = 2048;
const bundleUrlSchema = z.url().max(URL_MAX);
const gitCommitSchema = z.string().regex(/^[0-9a-f]{40}$/u);

// Keep the recursive public surface named in the emitted router declaration.
const listedSurfacesSchema: z.ZodType<readonly PluginSurfaceView[], readonly z.input<typeof pluginSurfaceViewSchema>[]> = strictTwin(
  z.array(pluginSurfaceViewSchema).readonly(),
);

export const pluginRouter = t.router({
  install: authedProcedure
    .input(z.strictObject({ bundleBase64: z.string(), grant: grantSchema }))
    .output(strictTwin(pluginViewSchema))
    .mutation(({ ctx, input }) => ctx.services.plugin.install({ caller: ctx.auth, bundle: decodeBundle(input.bundleBase64), grant: input.grant })),

  upgrade: authedProcedure
    .input(z.strictObject({ pluginId: pluginIdSchema, bundleBase64: z.string() }))
    .output(strictTwin(pluginViewSchema))
    .mutation(({ ctx, input }) => ctx.services.plugin.upgrade({ caller: ctx.auth, pluginId: input.pluginId, bundle: decodeBundle(input.bundleBase64) })),

  // ── URL INSTALL / PREVIEW (U8, seam 15 — the security-review subject). Both are
  //    MUTATIONS, not queries, and that is deliberate the same way `uiHostCall` is: each triggers SERVER EGRESS
  //    to a caller-supplied URL, and a GET-shaped door onto egress is both cacheable and outside the CSRF belt
  //    (which covers mutations only) — exactly the shape that belt exists to close. The URL is bounded at the
  //    wire; the SSRF wall is the service's `ctx.fetchBundle` (safeFetch ANY_HOST — https + private-range denial
  //    + byte cap), and the fetched bytes ride the SAME `parseBundle` funnel + consent a file install does.
  //
  //    `previewFromUrl` fetches+parses and returns the MANIFEST plus an exact-bundle SHA-256 for the consent
  //    screen. `installFromUrl` requires that identity back and refuses if a re-fetch changed before it mints
  //    the CALLER's own row. Neither takes a foreign id, so both remain sweep-EXEMPT.
  previewFromUrl: authedProcedure
    .input(z.strictObject({ url: bundleUrlSchema }))
    .output(strictTwin(pluginUrlPreviewSchema))
    .mutation(({ ctx, input, signal }) => ctx.services.plugin.previewFromUrl({ url: input.url, signal: procedureSignal(signal) })),

  installFromUrl: authedProcedure
    .input(z.strictObject({ url: bundleUrlSchema, expectedBundleHash: pluginBundleHashSchema, grant: grantSchema }))
    .output(strictTwin(pluginViewSchema))
    .mutation(({ ctx, input, signal }) =>
      ctx.services.plugin.installFromUrl({
        caller: ctx.auth,
        url: input.url,
        expectedBundleHash: input.expectedBundleHash,
        grant: input.grant,
        signal: procedureSignal(signal),
      }),
    ),

  // Git preview and install perform guarded server egress, then reuse the same bundle funnel and consent.
  previewFromGit: authedProcedure
    .input(z.strictObject({ url: bundleUrlSchema }))
    .output(strictTwin(pluginGitPreviewSchema))
    .mutation(({ ctx, input }) => ctx.services.plugin.previewFromGit({ url: input.url })),

  installFromGit: authedProcedure
    .input(z.strictObject({ url: bundleUrlSchema, expectedCommit: gitCommitSchema, grant: grantSchema }))
    .output(strictTwin(pluginViewSchema))
    .mutation(({ ctx, input }) =>
      ctx.services.plugin.installFromGit({ caller: ctx.auth, url: input.url, expectedCommit: input.expectedCommit, grant: input.grant }),
    ),

  // ── AUTO UPDATE-CHECK + TRUE ONE-CLICK UPGRADE (U8 2b). BOTH are MUTATIONS for the same
  //    reason the URL preview is: each triggers SERVER EGRESS to a plugin's remembered URL,
  //    and a GET-shaped door onto egress is cacheable + outside the CSRF belt (which covers mutations only).
  //
  //    `checkForUpdates` takes NO input — it walks the CALLER's own plugins (`listOwned` filters
  //    owner_id = caller), re-fetching each `url` manifest, asking each `git` remote for HEAD without cloning,
  //    and reading each SEEDED SHOWCASE row's version from the bundle this build ships — so it is sweep-EXEMPT
  //    like `list`/`listSurfaces` (no foreign id). Both stored-source upgrade verbs take a FOREIGN pluginId and
  //    join the PROBED set: each loads the owner-scoped row and NOT_FOUNDs a stranger BEFORE egress, then uses
  //    the unchanged reach-widening→disabled re-consent wall (never a silent update). Git additionally requires
  //    the exact 40-hex commit the preview returned, binding the reviewed manifest to the later clone. URL
  //    upgrades likewise require the exact bundle hash the preview returned.
  //
  //    `previewStoredUpgrade` is the review step between the two: a MUTATION for the same egress reason, it
  //    takes a FOREIGN pluginId and joins the PROBED set (owner-scoped load, NOT_FOUND before egress), and returns
  //    the version and widened reach the owner reads before choosing to apply.
  checkForUpdates: authedProcedure
    .output(z.array(pluginUpdateCheckSchema).readonly())
    .mutation(({ ctx, signal }) => ctx.services.plugin.checkForUpdates({ caller: ctx.auth, signal: procedureSignal(signal) })),

  previewStoredUpgrade: authedProcedure
    .input(pluginIdInputSchema)
    .output(strictTwin(pluginStoredUpgradePreviewSchema))
    .mutation(({ ctx, input, signal }) =>
      ctx.services.plugin.previewStoredUpgrade({ caller: ctx.auth, pluginId: input.pluginId, signal: procedureSignal(signal) }),
    ),

  upgradeFromStoredUrl: authedProcedure
    .input(z.strictObject({ pluginId: pluginIdSchema, expectedBundleHash: pluginBundleHashSchema }))
    .output(strictTwin(pluginViewSchema))
    .mutation(({ ctx, input, signal }) =>
      ctx.services.plugin.upgradeFromStoredUrl({
        caller: ctx.auth,
        pluginId: input.pluginId,
        expectedBundleHash: input.expectedBundleHash,
        signal: procedureSignal(signal),
      }),
    ),

  upgradeFromStoredGit: authedProcedure
    .input(z.strictObject({ pluginId: pluginIdSchema, expectedCommit: gitCommitSchema }))
    .output(strictTwin(pluginViewSchema))
    .mutation(({ ctx, input }) =>
      ctx.services.plugin.upgradeFromStoredGit({ caller: ctx.auth, pluginId: input.pluginId, expectedCommit: input.expectedCommit }),
    ),

  // ── THE SEEDED-EXAMPLE TWIN. `upgradeFromShowcase` sources the bytes from the bundle this build
  //    SHIPS rather than from a URL, so it triggers NO egress at all — it stays a mutation because it WRITES
  //    (it swaps a row's bundle through the same `upgrade` verb), which is the ordinary reason, not the egress
  //    one above. It takes a FOREIGN pluginId and joins the PROBED sweep set exactly like its stored-url twin:
  //    the service loads the owner-scoped row and NOT_FOUNDs a stranger BEFORE it asks whether that row is one
  //    of the examples — so a stranger cannot even learn that much about someone else's install.
  upgradeFromShowcase: authedProcedure
    .input(pluginIdInputSchema)
    .output(strictTwin(pluginViewSchema))
    .mutation(({ ctx, input }) => ctx.services.plugin.upgradeFromShowcase({ caller: ctx.auth, pluginId: input.pluginId })),

  // RE-CONSENT. `grant` is the WHOLE new confirmed subset (not a delta) and `acknowledgedNetHosts` is the
  // caller's echo of the exact `PluginView.netHosts` it displayed — the anti-TOCTOU pin the service refuses on
  // when `net.fetch` is in the grant. Validated with the manifest's OWN hostname grammar (`pluginNetHostSchema`)
  // rather than a second hand-rolled host rule; NO default, because a silently-defaulted `[]` would make
  // "the client forgot to send the echo" indistinguishable from "the owner saw an empty list". The provider ids and the
  // automation opt-in are the same echo for the rest of a widening, required for the same reason. `enable` is the
  // owner's approve-and-run, required so a caller states whether its consent act also starts the plugin.
  setGrant: authedProcedure
    .input(
      z.strictObject({
        pluginId: pluginIdSchema,
        grant: grantSchema,
        acknowledgedNetHosts: z.array(pluginNetHostSchema).max(NET_HOSTS_MAX),
        acknowledgedProviderIds: z.array(providerIdSchema).max(PLUGIN_PROVIDERS_MAX),
        acknowledgedMatchAutomationEvents: z.boolean(),
        enable: z.boolean(),
      }),
    )
    .output(strictTwin(pluginViewSchema))
    .mutation(
      async ({ ctx, input }) =>
        (
          await ctx.services.plugin.setGrant({
            caller: ctx.auth,
            pluginId: input.pluginId,
            grant: input.grant,
            acknowledgedNetHosts: input.acknowledgedNetHosts,
            acknowledgedProviderIds: input.acknowledgedProviderIds,
            acknowledgedMatchAutomationEvents: input.acknowledgedMatchAutomationEvents,
            enable: input.enable,
          })
        ).view,
    ),

  setEnabled: authedProcedure
    .output(z.void())
    .input(z.strictObject({ pluginId: pluginIdSchema, enabled: z.boolean() }))
    .mutation(({ ctx, input }) => ctx.services.plugin.setEnabled({ caller: ctx.auth, pluginId: input.pluginId, enabled: input.enabled })),

  uninstall: authedProcedure
    .output(z.void())
    .input(pluginIdInputSchema)
    .mutation(({ ctx, input }) => ctx.services.plugin.uninstall({ caller: ctx.auth, pluginId: input.pluginId })),

  list: authedProcedure.output(strictTwin(z.array(pluginViewSchema).readonly())).query(({ ctx }) => ctx.services.plugin.list({ caller: ctx.auth })),

  // ── SERVER-WIDE DISTRIBUTION (D147 clause (d)) — the only `adminProcedure`s on this router, and the
  //    exception that proves the rule above: the per-row verbs stay `authedProcedure` because their question
  //    is "is this row yours", while these three ask "may this caller publish to the deployment", which is a
  //    global-role question. The gate is DOUBLED on purpose (the `admin.linkSsoIdentity` posture): the ladder
  //    refuses a non-admin here at layer 1, and the domain verb re-checks with its injected `requireAdmin`, so
  //    neither half is load-bearing alone. Publishing MINTS disabled, zero-grant, consent-pending rows and
  //    runs nothing — there is deliberately no force-enable verb, and adding one would reopen D147 clause (b).
  installForAllUsers: adminProcedure
    .input(z.strictObject({ bundleBase64: z.string() }))
    .output(pluginFanoutResultSchema)
    .mutation(({ ctx, input }) => ctx.services.plugin.installForAllUsers({ caller: ctx.auth, bundle: decodeBundle(input.bundleBase64) })),

  // `slug` is the manifest id — a plain string by contract, never a branded id (a slug is the plugin author's
  // own namespace, validated by `pluginManifestSchema` at the trust edge, not minted by us).
  uninstallForAllUsers: adminProcedure
    .input(z.strictObject({ slug: pluginSlugSchema }))
    .output(pluginFanoutResultSchema)
    .mutation(({ ctx, input }) => ctx.services.plugin.uninstallForAllUsers({ caller: ctx.auth, slug: input.slug })),

  listDistributed: adminProcedure
    .output(z.array(distributedPluginViewSchema).readonly())
    .query(({ ctx }) => ctx.services.plugin.listDistributedPlugins({ caller: ctx.auth })),

  getLog: authedProcedure
    .input(pluginLogInputSchema)
    .output(z.array(pluginLogViewSchema).readonly())
    .query(({ ctx, input }) =>
      ctx.services.plugin.getLog({ caller: ctx.auth, pluginId: input.pluginId, ...(input.limit !== undefined ? { limit: input.limit } : {}) }),
    ),

  // The inline mode: run `code` once as the caller in `chatId`. The service gates chat authority
  // leak-free (a chat the caller can't read ⇒ NOT_FOUND) and returns the drained log + a contained `error`.
  runSnippet: authedProcedure
    .input(z.strictObject({ chatId: chatIdSchema, code: z.string().max(SNIPPET_CODE_MAX) }))
    .output(snippetResultSchema)
    .mutation(({ ctx, input }) => ctx.services.plugin.runSnippet({ caller: ctx.auth, chatId: input.chatId, code: input.code })),

  // ── The Tier-S UI-surface READ side. `listSurfaces` takes no input (the caller's
  //    own enabled plugins' surfaces — sweep-EXEMPT like `list`). `getSurfaceState`/`invokeUiAction` take a
  //    FOREIGN pluginId and are PROBED by the cross-tenant sweep as a stranger holding owner A's real id — the
  //    service gates each on the owner-scoped `getById` load (leak-free NOT_FOUND). `invokeUiAction` is the
  //    guest-action round-trip: the mutation surfaces a throwing handler as a typed refusal (house toast) and a
  //    repeat crash rides the 3-strike auto-disable.
  listSurfaces: authedProcedure.output(listedSurfacesSchema).query(({ ctx }) => ctx.services.plugin.listSurfaces({ caller: ctx.auth })),

  // The bundle-shipped image map for ONE owned plugin (`ui/assets/<name>` → CAS id), read by
  // the renderer when a spec names a bundle path. It takes a FOREIGN pluginId, so it joins the PROBED sweep
  // set beside `getSurfaceState`: the service's owner-scoped `getById` load is the gate, and a stranger
  // holding owner A's real id gets the same leak-free NOT_FOUND every other per-row plugin read gives.
  listBundleAssets: authedProcedure
    .input(pluginIdInputSchema)
    .output(z.array(pluginBundleAssetViewSchema).readonly())
    .query(({ ctx, input }) => ctx.services.plugin.listBundleAssets({ caller: ctx.auth, pluginId: input.pluginId })),

  getSurfaceState: authedProcedure
    .input(pluginSurfaceStateInputSchema)
    .output(pluginSurfaceStateSchema.nullable())
    .query(({ ctx, input }) =>
      ctx.services.plugin.getSurfaceState({
        caller: ctx.auth,
        pluginId: input.pluginId,
        surfaceId: input.surfaceId,
        ...(input.chatId === undefined ? {} : { chatId: input.chatId }),
      }),
    ),

  invokeUiAction: authedProcedure
    .input(
      z.strictObject({
        pluginId: pluginIdSchema,
        surfaceId: surfaceIdSchema,
        actionId: actionIdSchema,
        values: uiActionValuesSchema,
        chatId: chatIdSchema.optional(),
      }),
    )
    .output(pluginUiOutcomeSchema)
    .mutation(({ ctx, input, signal }) =>
      ctx.services.plugin.invokeUiAction({
        caller: ctx.auth,
        signal: procedureSignal(signal),
        pluginId: input.pluginId,
        surfaceId: input.surfaceId,
        actionId: input.actionId,
        values: input.values,
        ...(input.chatId === undefined ? {} : { chatId: input.chatId }),
      }),
    ),

  // ── TIER C. `uiHostCall` is the client guest's ONE relay: it takes a FOREIGN
  //    pluginId and joins the PROBED sweep set, and the service re-gates every call (owner scope → enabled →
  //    the closed proxyable tuple → the STORED grant → membership on any claimed room → per-fn zod → the
  //    per-plugin in-flight belt). It is a MUTATION, deliberately, even though most of its functions read: it
  //    can WRITE (the KV arms), tRPC queries are GET-shaped and cacheable, and the CSRF belt on this router only
  //    covers mutations — a read-shaped door onto a write op would be exactly the hole that belt exists for.
  //    RATE: the authed per-user `general` bucket (`entry/rate-limit-gate.ts`) bounds calls per window, and the
  //    domain's `UiHostCallGate` bounds how many run at once — the two together are the flood story (D46).
  //    `reportUiCrash` also takes a foreign id and is PROBED.
  uiHostCall: authedProcedure
    .input(
      z.strictObject({
        pluginId: pluginIdSchema,
        // The wire cap on the fn NAME. Lax on shape (the service checks membership in the closed tuple, which
        // is the real gate) but bounded on size, because an unbounded string reaches the log and the error path.
        fn: z.string().max(FN_NAME_MAX),
        // Bounded BEFORE it is parsed — the whole reason the arguments cross as a string (see the contract's
        // `PLUGIN_UI_HOST_CALL_ARGS_MAX_BYTES`): a byte cap on a JSON document costs nothing to enforce, a byte
        // cap on a materialized object costs the materialization you were trying to avoid. The bound is BYTES, as
        // the constant names it — `.max()` measures UTF-16 code UNITS, which under-counts a multi-byte document
        // (a cap of N code units admits up to ~3N bytes), so it is only the cheap coarse pre-bound and the
        // `refine` is the true byte cap. (`ui-host-call.ts` calls this "the byte cap at the transport edge".)
        argsJson: z
          .string()
          .max(PLUGIN_UI_HOST_CALL_ARGS_MAX_BYTES)
          .refine((s) => Buffer.byteLength(s, "utf8") <= PLUGIN_UI_HOST_CALL_ARGS_MAX_BYTES, {
            error: `argsJson exceeds the ${PLUGIN_UI_HOST_CALL_ARGS_MAX_BYTES}-byte cap`,
          }),
        chatId: chatIdSchema.optional(),
      }),
    )
    .output(pluginUiHostCallResultSchema)
    .mutation(({ ctx, input }) =>
      ctx.services.plugin.uiHostCall({
        caller: ctx.auth,
        pluginId: input.pluginId,
        fn: input.fn,
        argsJson: input.argsJson,
        ...(input.chatId === undefined ? {} : { chatId: input.chatId }),
      }),
    ),

  reportUiCrash: authedProcedure
    .output(z.void())
    .input(z.strictObject({ pluginId: pluginIdSchema, surfaceId: surfaceIdSchema, reason: z.string().max(CRASH_REASON_MAX) }))
    .mutation(({ ctx, input }) =>
      ctx.services.plugin.reportUiCrash({ caller: ctx.auth, pluginId: input.pluginId, surfaceId: input.surfaceId, reason: input.reason }),
    ),

  // ── The U5 COMMAND pair. `listCommands` takes no input (the caller's own enabled
  //    plugins' commands — sweep-EXEMPT like `list`/`listSurfaces`). `invokeUiCommand` takes a FOREIGN pluginId
  //    AND a foreign chatId, so it is PROBED by the cross-tenant sweep on BOTH: the service gates the plugin on
  //    the owner-scoped `getById` and the chat through the same leak-free `resolveChatAuthority` the snippet
  //    gate uses (a chat the caller cannot read ⇒ NOT_FOUND, never an existence oracle).
  listCommands: authedProcedure
    .output(strictTwin(z.array(pluginCommandViewSchema).readonly()))
    .query(({ ctx }) => ctx.services.plugin.listCommands({ caller: ctx.auth })),

  // `listMacros` is the `listCommands` twin: no input, the caller's own enabled plugins' macros, sweep-EXEMPT.
  listMacros: authedProcedure
    .output(strictTwin(z.array(pluginMacroViewSchema).readonly()))
    .query(({ ctx }) => ctx.services.plugin.listMacros({ caller: ctx.auth })),

  invokeUiCommand: authedProcedure
    .input(
      z.strictObject({
        pluginId: pluginIdSchema,
        name: z.string().regex(PLUGIN_COMMAND_NAME_RE),
        args: z.string().max(PLUGIN_COMMAND_ARGS_MAX),
        // The TYPED-ARG bag — a COARSE shape gate here (the ident-key grammar, the scalar union, the declared
        // arg-count cap); the SEMANTIC gate (required/type/enum against the resident command's own specs) is the
        // service's `pluginCommandArgsSchema` re-validation. Defaulted so a caller sending only `args` is unchanged.
        values: z
          .record(z.string().regex(PLUGIN_COMMAND_ARG_NAME_RE), z.union([z.string().max(PLUGIN_COMMAND_ARGS_MAX), z.number(), z.boolean()]))
          .refine((v) => Object.keys(v).length <= PLUGIN_COMMAND_ARGS_DECLARED_MAX, { error: "too many command arguments" })
          .default({}),
        chatId: chatIdSchema.nullable(),
        composerDraft: pluginComposerDraftSchema.optional(),
      }),
    )
    .output(pluginUiOutcomeSchema)
    .mutation(({ ctx, input, signal }) =>
      ctx.services.plugin.invokeUiCommand({
        caller: ctx.auth,
        signal: procedureSignal(signal),
        pluginId: input.pluginId,
        name: input.name,
        args: input.args,
        values: input.values,
        chatId: input.chatId,
        ...(input.composerDraft === undefined ? {} : { composerDraft: input.composerDraft }),
      }),
    ),

  // ── The DISPLAY-transform round-trip (seam 14, U6). Both are sweep-EXEMPT for the SAME
  //    reason `listSurfaces` is: neither takes a foreign id. `transformForDisplay` takes a chatId + messageId,
  //    but it READS nothing with them — they are handed to the guest as its `env`, and the only text in play is
  //    text the caller's own client supplied and only the caller receives back. Nothing is persisted, and no
  //    authority is derived from any input; the gate is the owner-scoped read of the caller's own plugin rows.
  listDisplayTransforms: authedProcedure
    .output(z.array(pluginDisplayTransformViewSchema).readonly())
    .query(({ ctx }) => ctx.services.plugin.listDisplayTransforms({ caller: ctx.auth })),

  transformForDisplay: authedProcedure
    .input(z.strictObject({ chatId: chatIdSchema, messageId: messageIdSchema, text: z.string().max(PLUGIN_TEXT_MAX_CHARS) }))
    .output(pluginDisplayTransformResultSchema)
    .query(({ ctx, input }) =>
      ctx.services.plugin.transformForDisplay({ caller: ctx.auth, chatId: input.chatId, messageId: input.messageId, text: input.text }),
    ),
});
