// transport/trpc/routers/connection — the connections + Model-roles + catalog + diagnostics surface
// (docs/law/Tier-4-Transport.md; inference program §3.3/§5.3a). Thin: validate → `ctx.services.connection.<verb>`
// → map errors. The turn-time `resolve`/`availability` verbs are internal (chat's turn path) — NOT exposed.
// Every row read or written is the CALLER's (`principal.userId` is the owner predicate at the domain).
//
// docs/law/Tier-4-Transport.md Esoteric 9: `draftCatalogModels`, `probe`, `verifyAuth`, `inspectEndpoint` and `refreshCatalog` are
// `.mutation()` despite being read-shaped — each dials an endpoint (a user-supplied
// `baseUrl` is an SSRF surface; the F12 admission + the egress guard judge it) or spends a tiny generation, so
// they keep the CSRF gate tRPC applies to mutations. Do NOT demote to `.query()`.

import { credentialHealthSchema } from "@orb/contracts/credentials";
import {
  adminProviderPatchSchema,
  adminProviderViewSchema,
  bindingActorSchema,
  bindingViewSchema,
  capabilityTargetSchema,
  connectionApiSchema,
  connectionBindingSchema,
  connectionExtrasSchema,
  connectionRefSchema,
  connectionTransportSchema,
  connectionViewSchema,
  declaredCapabilitySchema,
  embedSpaceChangePreviewSchema,
  listBindingsInputSchema,
  modelCheckSchema,
  modelIdSchema,
  modelListingSchema,
  promptCacheSettingsSchema,
  providerAvailabilitySchema,
  providerDefSchema,
  providerGenerationIdSchema,
  providerIdSchema,
  resolvedConnectionViewSchema,
  routableTaskSchema,
  TOKENIZE_WORD_CHARS_MAX,
  TOKENIZE_WORDS_MAX,
  tokenizeResultSchema,
} from "@orb/contracts/inference";
import { accountCreditsSchema, endpointInspectionSchema, generationCostSchema, verifyAuthResultSchema } from "@orb/contracts/providers";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { strictTwin } from "@orb/kit/zod-schema";
import { z } from "zod";
import { catalogRefreshOutcomeSchema, connectionCapabilityViewSchema } from "#domain/connection";
import { adminProcedure, authedProcedure, procedureSignal, t } from "../trpc.ts";

const connectionId = connectionRefSchema.shape.connectionId;
/** A label is a short user-facing name (the pane auto-mints `<provider> · <model>`). */
const LABEL_MAX_CHARS = 120;

/** The writable fields of a row (`ConnectionFields` at the domain) — `create` takes them whole, `update` a
 *  FIELD-WISE patch (ground5 M6: never a GET→whole-blob PUT). */
const connectionFields = z.strictObject({
  label: z.string().min(1).max(LABEL_MAX_CHARS).optional(),
  providerId: providerIdSchema,
  credentialId: typeIdSchema(ID_PREFIX.userCredential).nullable(),
  baseUrl: z.string().min(1).nullable(),
  model: modelIdSchema,
  api: connectionApiSchema.optional(),
  declared: declaredCapabilitySchema.nullable().optional(),
  extras: connectionExtrasSchema.nullable().optional(),
  transport: connectionTransportSchema.nullable().optional(),
  modelCheck: modelCheckSchema.optional(),
  allowBackground: z.boolean().optional(),
  promptCache: promptCacheSettingsSchema.nullable().optional(),
});

export const connectionRouter = t.router({
  // ── the user's rows
  list: authedProcedure.output(strictTwin(z.array(connectionViewSchema).readonly())).query(({ ctx }) => ctx.services.connection.list({ principal: ctx.auth })),

  get: authedProcedure
    .input(z.strictObject({ connectionId }))
    .output(strictTwin(connectionViewSchema))
    .query(({ ctx, input }) => ctx.services.connection.get({ principal: ctx.auth, connectionId: input.connectionId })),

  create: authedProcedure
    .input(strictTwin(connectionFields))
    .output(strictTwin(connectionViewSchema))
    .mutation(({ ctx, input }) => ctx.services.connection.create({ principal: ctx.auth, ...input })),

  update: authedProcedure
    .input(strictTwin(z.strictObject({ connectionId, patch: connectionFields.partial() })))
    .output(strictTwin(connectionViewSchema))
    .mutation(({ ctx, input }) => ctx.services.connection.update({ principal: ctx.auth, connectionId: input.connectionId, patch: input.patch })),

  remove: authedProcedure
    .output(z.void())
    .input(z.strictObject({ connectionId }))
    .mutation(({ ctx, input }) => ctx.services.connection.remove({ principal: ctx.auth, connectionId: input.connectionId })),

  // The caller's OWN chat connection end-to-end, credential-free — the params panel + rpg lite gate read it.
  resolveChatCapability: authedProcedure
    .input(z.strictObject({ target: capabilityTargetSchema.optional() }).optional())
    .output(strictTwin(resolvedConnectionViewSchema))
    .query(({ ctx, input, signal }) =>
      ctx.services.connection.resolveChatCapability({
        principal: ctx.auth,
        signal: procedureSignal(signal),
        ...(input?.target !== undefined ? { target: input.target } : {}),
      }),
    ),

  // The logit-bias editor's live display: what each word tokenizes to on the targeted connection's server.
  tokenizeWords: authedProcedure
    .input(
      z.strictObject({ target: capabilityTargetSchema.optional(), words: z.array(z.string().min(1).max(TOKENIZE_WORD_CHARS_MAX)).max(TOKENIZE_WORDS_MAX) }),
    )
    .output(strictTwin(tokenizeResultSchema))
    .query(({ ctx, input, signal }) =>
      ctx.services.connection.tokenizeWords({
        principal: ctx.auth,
        signal: procedureSignal(signal),
        words: input.words,
        ...(input.target !== undefined ? { target: input.target } : {}),
      }),
    ),

  // `listFacts` fetches the server's model list and the reads that load no model, never a per-model probe: the add
  // dialog's read right after a save, which must not load or wake a local model only to learn its limits.
  capabilities: authedProcedure
    .input(z.strictObject({ connectionId, listFacts: z.literal(true).optional() }))
    .output(strictTwin(connectionCapabilityViewSchema))
    .query(({ ctx, input, signal }) =>
      ctx.services.connection.capabilities({
        principal: ctx.auth,
        connectionId: input.connectionId,
        signal: procedureSignal(signal),
        ...(input.listFacts === undefined ? {} : { listFacts: input.listFacts }),
      }),
    ),

  // ── Model roles (`connection_bindings`; "binding" is a schema word — the pane says "Model roles", §5.3a)
  listBindings: authedProcedure
    .input(listBindingsInputSchema)
    .output(strictTwin(z.array(bindingViewSchema).readonly()))
    .query(({ ctx, input, signal }) =>
      ctx.services.connection.listBindings({
        principal: ctx.auth,
        signal: procedureSignal(signal),
        ...(input?.actor !== undefined ? { actor: input.actor } : {}),
      }),
    ),

  setBinding: authedProcedure
    .input(z.strictObject({ task: routableTaskSchema, connectionId: connectionId.nullable(), actor: bindingActorSchema.optional() }))
    .output(connectionBindingSchema)
    .mutation(({ ctx, input }) =>
      ctx.services.connection.setBinding({
        principal: ctx.auth,
        task: input.task,
        connectionId: input.connectionId,
        ...(input.actor !== undefined ? { actor: input.actor } : {}),
      }),
    ),

  useForEverything: authedProcedure
    .input(z.strictObject({ connectionId }))
    .output(z.array(connectionBindingSchema).readonly())
    .mutation(({ ctx, input }) => ctx.services.connection.useForEverything({ principal: ctx.auth, connectionId: input.connectionId })),

  // The caller's own pending embedder change, read before it is written: would it rebuild the index, and how much.
  // The probe dials the selected embedder. POST keeps prospective headers out of the URL.
  embedSpaceChangePreview: authedProcedure
    .input(
      strictTwin(
        z.strictObject({
          change: z.discriminatedUnion("kind", [
            z.strictObject({ kind: z.literal("bind"), task: routableTaskSchema, connectionId: connectionId.nullable() }),
            z.strictObject({ kind: z.literal("update"), connectionId, patch: connectionFields.partial() }),
            z.strictObject({ kind: z.literal("everywhere"), connectionId }),
          ]),
        }),
      ),
    )
    .output(embedSpaceChangePreviewSchema)
    .mutation(({ ctx, input, signal }) =>
      ctx.services.connection.previewEmbedSpaceChange({ principal: ctx.auth, change: input.change, signal: procedureSignal(signal) }),
    ),

  // ── catalogs
  catalogModels: authedProcedure
    .input(z.strictObject({ connectionId }))
    .output(strictTwin(modelListingSchema))
    .query(({ ctx, input, signal }) =>
      ctx.services.connection.catalogModels({ principal: ctx.auth, connectionId: input.connectionId, signal: procedureSignal(signal) }),
    ),

  // The add dialog's model list for a row that does not exist yet, fetched SERVER-SIDE (a browser cannot reach a
  // user's loopback box, §7.4): the provider being authored, its key (a saved credential by id, the caller's,
  // or the raw draft key), and an endpoint row's own server. Dials out, hence a mutation.
  draftCatalogModels: authedProcedure
    .input(
      z.strictObject({
        providerId: providerIdSchema,
        credentialId: typeIdSchema(ID_PREFIX.userCredential).optional(),
        key: z.string().optional(),
        baseUrl: z.string().min(1).optional(),
        headers: z.record(z.string(), z.string()).optional(),
      }),
    )
    .output(strictTwin(modelListingSchema))
    .mutation(({ ctx, input, signal }) => ctx.services.connection.draftCatalogModels({ principal: ctx.auth, ...input, signal: procedureSignal(signal) })),

  refreshCatalog: adminProcedure
    .input(z.strictObject({ providerId: providerIdSchema }))
    .output(catalogRefreshOutcomeSchema)
    .mutation(({ ctx, input }) => ctx.services.connection.refreshCatalog({ providerId: input.providerId })),

  // ── diagnostics (each against ONE of the caller's rows)
  probe: authedProcedure
    .input(z.strictObject({ connectionId }))
    .output(credentialHealthSchema)
    .mutation(({ ctx, input, signal }) =>
      ctx.services.connection.probe({ principal: ctx.auth, connectionId: input.connectionId, signal: procedureSignal(signal) }),
    ),

  accountCredits: authedProcedure
    .input(z.strictObject({ connectionId }))
    .output(accountCreditsSchema)
    .query(({ ctx, input, signal }) =>
      ctx.services.connection.accountCredits({ principal: ctx.auth, connectionId: input.connectionId, signal: procedureSignal(signal) }),
    ),

  generationCost: authedProcedure
    .input(
      z.strictObject({
        connectionId,
        generationId: providerGenerationIdSchema,
      }),
    )
    .output(generationCostSchema)
    .query(({ ctx, input, signal }) =>
      ctx.services.connection.generationCost({
        principal: ctx.auth,
        connectionId: input.connectionId,
        generationId: input.generationId,
        signal: procedureSignal(signal),
      }),
    ),

  // The `claude-sub` row's runtime auth check: a tiny generation, so a mutation (§8.4-6).
  verifyAuth: authedProcedure
    .input(z.strictObject({ connectionId }))
    .output(verifyAuthResultSchema)
    .mutation(({ ctx, input, signal }) =>
      ctx.services.connection.verifyAuth({ principal: ctx.auth, connectionId: input.connectionId, signal: procedureSignal(signal) }),
    ),

  inspectEndpoint: authedProcedure
    .input(z.strictObject({ connectionId }))
    .output(strictTwin(endpointInspectionSchema))
    .mutation(({ ctx, input, signal }) =>
      ctx.services.connection.inspectEndpoint({ principal: ctx.auth, connectionId: input.connectionId, signal: procedureSignal(signal) }),
    ),

  // ── providers: what the picker may offer the caller (every row it may use, with its wire's build state, §5.3a)
  providersAvailable: authedProcedure
    .output(strictTwin(z.array(providerAvailabilitySchema).readonly()))
    .query(({ ctx }) => ctx.services.connection.providersAvailable({ principal: ctx.auth })),

  // ── admin provider rows: deployment-wide definitions every user's picker offers (the domain re-checks admin)
  adminProviders: adminProcedure
    .output(strictTwin(z.array(adminProviderViewSchema).readonly()))
    .query(({ ctx }) => ctx.services.connection.listAdminProviders({ principal: ctx.auth })),

  createAdminProvider: adminProcedure
    .input(z.strictObject({ provider: strictTwin(providerDefSchema) }))
    .output(strictTwin(adminProviderViewSchema))
    .mutation(({ ctx, input }) => ctx.services.connection.createAdminProvider({ principal: ctx.auth, provider: input.provider })),

  updateAdminProvider: adminProcedure
    .input(z.strictObject({ providerId: providerIdSchema, patch: adminProviderPatchSchema }))
    .output(strictTwin(adminProviderViewSchema))
    .mutation(({ ctx, input }) => ctx.services.connection.updateAdminProvider({ principal: ctx.auth, providerId: input.providerId, patch: input.patch })),

  removeAdminProvider: adminProcedure
    .input(z.strictObject({ providerId: providerIdSchema }))
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.connection.removeAdminProvider({ principal: ctx.auth, providerId: input.providerId })),
});
