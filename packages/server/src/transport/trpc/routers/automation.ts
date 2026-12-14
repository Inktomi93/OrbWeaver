// transport/trpc/routers/automation — the client-facing surface of the automation LEAF (rule lists + preset
// minting + lifecycle actions + fire logs for chat Rules and the Automation settings pane).
// AUTHORITY FOLLOWS THE RULE'S SCOPE, decided in the domain guard, never here:
//   • a CHAT-scoped rule — `can(principal, "host", {kind:"chat", membership})` over the chat's membership; a
//     non-member collapses to a leak-free NOT_FOUND, a member-not-host propagates `can()`'s FORBIDDEN.
//   • an OWNER-GLOBAL rule (C5) — the caller must BE the author; anyone else gets NOT_FOUND, because that
//     lane is visible to exactly one person and FORBIDDEN would make a rule id an existence oracle.
// Thin: validate the wire schema → `principal: ctx.auth` → the acting verb.
// The preset VOCABULARY is NOT re-spelled here — the wire wrappers reference `@orb/contracts/automation`'s
// preset id + knob schemas (one home per shape — Spine-TypeScript-and-Patterns §7.5). testRule's dry-run
// synthesizes its fact from the rule's trigger, so the wire takes no sample event. The per-user global-variable verbs
// are NOT exposed here (this pane is rule-scoped; globals are a later settings surface). Result shapes flow
// to the client via tRPC `inferOutput` — no domain result type (RuleView/FireView/TestRunResult) duplicated.
// THE LIVE FEED IS NOT HERE: the per-chat automation bus folded onto the multiplexed socket at SSE-1 S4 and
// is now the `automation` ROOM (`transport/trpc/stream/sources/automation.ts`) — this router is request/
// response only, and D118 keeps a `.subscription(` from coming back to it.

import {
  AUTOMATION_BUDGET_MAX_FIRES_PER_HOUR,
  automationChatInputSchema,
  automationRuleCreateSchema,
  automationRuleReorderSchema,
  automationRuleTimeZoneSchema,
  automationRuleToolsSchema,
  automationRuleUpdateSchema,
  fireViewSchema,
  ownerBudgetViewSchema,
  rulePresetIdSchema,
  rulePresetKnobValuesSchema,
  rulePresetViewSchema,
  ruleViewSchema,
  runRuleNowResultSchema,
  testRunResultSchema,
} from "@orb/contracts/automation";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { AUTOMATION_FIRES_LIST_MAX_LIMIT, buddyFireViewSchema } from "#domain/automation";
import { authedProcedure, t } from "../trpc.ts";

export const automationRouter = t.router({
  createRule: authedProcedure
    .input(automationRuleCreateSchema)
    .output(ruleViewSchema)
    .mutation(({ ctx, input }) => ctx.services.automation.createRule({ ...input, principal: ctx.auth })),

  updateRule: authedProcedure
    .input(automationRuleUpdateSchema)
    .output(ruleViewSchema)
    .mutation(({ ctx, input }) => ctx.services.automation.updateRule({ ...input, principal: ctx.auth })),

  reorderRules: authedProcedure
    .output(z.void())
    .input(automationRuleReorderSchema)
    .mutation(({ ctx, input }) => ctx.services.automation.reorderRules({ ...input, principal: ctx.auth })),

  listRuleTools: authedProcedure
    .input(z.strictObject({}).optional())
    .output(automationRuleToolsSchema)
    .query(({ ctx }) => ctx.services.automation.listRuleTools({ principal: ctx.auth })),
  // The host-only rule list is position-ordered.
  listRules: authedProcedure
    .output(z.array(ruleViewSchema))
    .input(automationChatInputSchema)
    .query(({ ctx, input }) => ctx.services.automation.listRules({ principal: ctx.auth, chatId: input.chatId })),

  setRuleEnabled: authedProcedure
    .output(z.void())
    .input(z.strictObject({ ruleId: typeIdSchema(ID_PREFIX.automationRule), enabled: z.boolean() }))
    .mutation(({ ctx, input }) => ctx.services.automation.setRuleEnabled({ principal: ctx.auth, ruleId: input.ruleId, enabled: input.enabled })),

  // The buddy kill switch (D364): every rule the caller's buddy made turns off. No input: it acts on the caller's own rows.
  disableBuddyRules: authedProcedure
    .output(z.strictObject({ disabled: z.int().nonnegative() }))
    .mutation(async ({ ctx }) => ({ disabled: await ctx.services.automation.disableBuddyRules({ principal: ctx.auth }) })),

  // RULED F4's per-rule OPT-OUT (spec row B4) — whether a RATE REFUSAL of this rule still offers the host
  // the "run it now?" invitation. Its OWN procedure preserves the rule's mint provenance when the preference
  // flips. Same rule-scoped host gate as `setRuleEnabled`, which is the procedure this one is shaped on.
  setRuleSuggestOnRefusal: authedProcedure
    .output(z.void())
    .input(z.strictObject({ ruleId: typeIdSchema(ID_PREFIX.automationRule), suggestOnRefusal: z.boolean() }))
    .mutation(({ ctx, input }) =>
      ctx.services.automation.setRuleSuggestOnRefusal({ principal: ctx.auth, ruleId: input.ruleId, suggestOnRefusal: input.suggestOnRefusal }),
    ),

  deleteRule: authedProcedure
    .output(z.void())
    .input(z.strictObject({ ruleId: typeIdSchema(ID_PREFIX.automationRule) }))
    .mutation(({ ctx, input }) => ctx.services.automation.deleteRule({ principal: ctx.auth, ruleId: input.ruleId })),

  // The preset catalogue READ (S3) — the picker's read model: the committed presets projected to
  // id/title/summary/knob descriptors, in catalogue order. Static (no principal/chat/db), but authed: the
  // picker is a host-only surface and the vocabulary is not public. The CEL predicates + arm handlers stay
  // domain-side — only the projection crosses the wire (`@orb/contracts/automation`'s `RulePresetView`).
  listRulePresets: authedProcedure.output(z.array(rulePresetViewSchema)).query(({ ctx }) => ctx.services.automation.listRulePresets()),

  // Mint a preset's ordered RULE SET into a chat (S3). Thin driver: the wire validates the id + the partial
  // knob-override bag SHAPE; the verb resolves the overrides against the named preset's own descriptors (a
  // typed refusal on anything off-shape or out of bounds), substitutes them into the CEL sources as literals,
  // and validates every rule through the shared planner after one scope gate, committing the set atomically.
  // Every minted rule is born DISABLED. An absent `knobs` takes every descriptor default (exactOptional).
  // `chatId` nullable for the same reason `createRule`'s is — and the verb additionally refuses a chat that
  // DISAGREES with the named preset's own declared scope, in both directions.
  createRuleFromPreset: authedProcedure
    .output(z.array(ruleViewSchema))
    .input(
      automationRuleTimeZoneSchema.extend({
        chatId: typeIdSchema(ID_PREFIX.chat).nullable(),
        presetId: rulePresetIdSchema,
        knobs: rulePresetKnobValuesSchema.optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.services.automation.createRuleFromPreset({
        principal: ctx.auth,
        chatId: input.chatId,
        presetId: input.presetId,
        timeZone: input.timeZone,
        ...(input.knobs === undefined ? {} : { knobs: input.knobs }),
      }),
    ),

  // The dry-run: evaluate the predicate + render every arm's templates, executing NOTHING (the editor's
  // diagnostics surface). The fact is synthesized in the verb from the rule's trigger.
  testRule: authedProcedure
    .output(testRunResultSchema)
    .input(z.strictObject({ ruleId: typeIdSchema(ID_PREFIX.automationRule) }))
    .mutation(({ ctx, input }) => ctx.services.automation.testRule({ principal: ctx.auth, ruleId: input.ruleId })),

  // R7 — run ONE rule NOW (host-only): a fresh dispatch at depth 0. The TWIN of testRule, not a widening of
  // it: testRule executes NOTHING and stays that way, this one really runs the rule. Its one gate exemption
  // (the engine's fire-rate cap) is argued in the verb; every belt inside the arm's own pipeline still bites.
  runRuleNow: authedProcedure
    .output(runRuleNowResultSchema)
    .input(z.strictObject({ ruleId: typeIdSchema(ID_PREFIX.automationRule) }))
    .mutation(({ ctx, input }) => ctx.services.automation.runRuleNow({ principal: ctx.auth, ruleId: input.ruleId })),

  // S4 — the suggest/confirm pair (host-only). The suggestion id is the CLAIM handle the card carries: it
  // reaches the client on the host-only `suggestionRaised` bus event and comes back here. Take-once lives in
  // the verb, so a double-click's loser gets NOT_FOUND rather than a second execution.
  confirmSuggestion: authedProcedure
    .output(z.void())
    .input(z.strictObject({ suggestionId: typeIdSchema(ID_PREFIX.automationSuggestion) }))
    .mutation(({ ctx, input }) => ctx.services.automation.confirmSuggestion({ principal: ctx.auth, suggestionId: input.suggestionId })),

  dismissSuggestion: authedProcedure
    .output(z.void())
    .input(z.strictObject({ suggestionId: typeIdSchema(ID_PREFIX.automationSuggestion) }))
    .mutation(({ ctx, input }) => ctx.services.automation.dismissSuggestion({ principal: ctx.auth, suggestionId: input.suggestionId })),

  // The fire-log debug surface (host-only, newest first) — the "why didn't my rule fire" answer.
  listFires: authedProcedure
    .output(z.array(fireViewSchema))
    .input(z.strictObject({ ruleId: typeIdSchema(ID_PREFIX.automationRule), limit: z.int().min(1).max(AUTOMATION_FIRES_LIST_MAX_LIMIT).optional() }))
    .query(({ ctx, input }) =>
      ctx.services.automation.listFires({
        principal: ctx.auth,
        ruleId: input.ruleId,
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      }),
    ),

  // B11 — the room ACTIVITY read (host-only, newest first): this chat's fire log ACROSS all its rules, the
  // "what happened out-of-band while I was away" surface the chat Activity tab renders. Chat-scoped, so the
  // domain guard is `requireChatHost(chatId)` — a non-member passing a foreign chatId collapses to a leak-free
  // NOT_FOUND, exactly like `listRules`. Same page ceiling as `listFires`.
  listChatActivity: authedProcedure
    .output(z.array(fireViewSchema))
    .input(z.strictObject({ chatId: typeIdSchema(ID_PREFIX.chat), limit: z.int().min(1).max(AUTOMATION_FIRES_LIST_MAX_LIMIT).optional() }))
    .query(({ ctx, input }) =>
      ctx.services.automation.listChatActivity({
        principal: ctx.auth,
        chatId: input.chatId,
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      }),
    ),

  // The Den's fire read: the fires the caller's OWN familiar-authored rules raised, across every
  // room and the library, newest first. Owner-scoped and id-less, the `listOwnerRules` posture: the scope is
  // `ctx.auth.userId`, so there is no other author's lane to name and nothing for a gate to refuse.
  listBuddyFires: authedProcedure
    .output(z.array(buddyFireViewSchema))
    .input(z.strictObject({ limit: z.int().min(1).max(AUTOMATION_FIRES_LIST_MAX_LIMIT).optional() }))
    .query(({ ctx, input }) =>
      ctx.services.automation.listBuddyFires({
        principal: ctx.auth,
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      }),
    ),

  // ── C5: the OWNER-GLOBAL lane (the Automation settings pane's three procedures) ──────────────────
  // NONE OF THEM TAKES AN ID, and that is the whole authority story rather than a missing gate: the plane is
  // single-owned (D18), so the scope IS `ctx.auth.userId` and there is no other lane a caller could name.
  // The rule LIFECYCLE verbs the pane also drives (setRuleEnabled / deleteRule / testRule / runRuleNow /
  // listFires) are the SAME procedures the chat surface uses — they take a ruleId and the domain guard
  // answers for its scope, so the pane needs no duplicates of them.

  listOwnerRules: authedProcedure.output(z.array(ruleViewSchema)).query(({ ctx }) => ctx.services.automation.listOwnerRules({ principal: ctx.auth })),

  getOwnerBudgets: authedProcedure.output(ownerBudgetViewSchema).query(({ ctx }) => ctx.services.automation.getOwnerBudgets({ principal: ctx.auth })),

  // The owner-wide fire-rate cap mirrors the domain verb's authoritative ceiling at the wire edge.
  setOwnerBudgets: authedProcedure
    .output(z.void())
    .input(z.strictObject({ maxFiresPerHour: z.int().min(0).max(AUTOMATION_BUDGET_MAX_FIRES_PER_HOUR).optional() }))
    .mutation(({ ctx, input }) =>
      ctx.services.automation.setOwnerBudgets({
        principal: ctx.auth,
        ...(input.maxFiresPerHour === undefined ? {} : { maxFiresPerHour: input.maxFiresPerHour }),
      }),
    ),
});
