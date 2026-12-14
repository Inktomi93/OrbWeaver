// transport/trpc/routers/buddy — the buddy surface (D60). authed; every procedure acts for its caller only, so it
// takes no target user. Thin: `ctx.services.buddy.<verb>`. The workbench run has no procedure: the buddy's loop is
// its caller, never a user's request. `send` starts a build; its row is read and stopped through the workloads doors.

import { automationRuleTimeZoneSchema } from "@orb/contracts/automation";
import type { BuddyProposalKind } from "@orb/contracts/buddy";
import {
  BUDDY_HATCH_BRIEF_MAX,
  BUDDY_MERGE_CHOICES,
  BUDDY_OWN_SHEET_ROWS,
  BUDDY_SESSION_NAME_MAX,
  BUDDY_SNAPSHOT_KINDS,
  buddyDrawnPetSchema,
  buddyFeedInputSchema,
  buddyHatchFormSchema,
  buddyHatchLockSchema,
  buddyHatchPackResultSchema,
  buddyHatchRowDrawSchema,
  buddyHatchRunViewSchema,
  buddyHatchTraceInputSchema,
  buddyHatchTraceReadSchema,
  buddyPetSchema,
  buddyTraceInputSchema,
} from "@orb/contracts/buddy";
import { tokenProvenanceSchema, toolCallIdSchema } from "@orb/contracts/chat";
import { agentActionSchema } from "@orb/contracts/identity";
import { modelIdSchema, tokenPricingSchema } from "@orb/contracts/inference";
import type { PluginBudgetUse, PluginOwnerBudgets } from "@orb/contracts/plugin";
import { pluginManifestSchema, pluginViewSchema } from "@orb/contracts/plugin";
import { pageDirectionShape } from "@orb/contracts/rpc";
import { appSettingsSchema } from "@orb/contracts/settings";
import { buddyBuildWorkloadParams, workloadRefSchema } from "@orb/contracts/workloads";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { jsonValueSchema } from "@orb/kit/json";
import { strictTwin } from "@orb/kit/zod-schema";
import { z } from "zod";
import type {
  BuddyApplied,
  BuddyApproval,
  BuddyBudgetView,
  BuddyContextView,
  BuddyDraftsReview,
  BuddyHistoryPage,
  BuddyListedSession,
  BuddyProposalViews,
  BuddySession,
  BuddySessionFile,
  BuddySnapshotFileDiff,
  BuddyTranscriptEntry,
  BuddyUpstreamMerge,
} from "#domain/buddy";
import {
  BUDDY_ACTIVITIES,
  BUDDY_DIFF_BASES,
  BUDDY_FILE_CHANGES,
  BUDDY_FORK_SOURCE_KINDS,
  BUDDY_HOST_COMMANDS,
  BUDDY_MERGE_FROM,
  BUDDY_SNAPSHOT_AUTHORS,
  buddyCompanionViewSchema,
  buddyExampleSchema,
  buddyGreetingSchema,
  buddyHatchMirrorRowSchema,
  buddyLimitSchema,
  buddyMemoryViewSchema,
  buddyRuleProposalViewSchema,
  buddySettingsSectionSchema,
  buddyTraceReadSchema,
} from "#domain/buddy";
import { pluginBundleReviewSchema } from "#domain/plugin";
import { connectionDraftCheckSchema } from "#primitives/inference";
import { authedProcedure, procedureSignal, t } from "../trpc.ts";

const sessionNameSchema = z.string().trim().min(1).max(BUDDY_SESSION_NAME_MAX);
const sessionInputSchema = z.strictObject({ sessionId: typeIdSchema(ID_PREFIX.buddyBranch) });
const snapshotIdSchema = typeIdSchema(ID_PREFIX.buddySnapshot);

const sessionSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.buddyBranch),
  name: z.string(),
  headSnapshotId: snapshotIdSchema,
  createdAt: z.number(),
  updatedAt: z.number(),
}) satisfies z.ZodType<BuddySession>;

const listedSessionSchema = sessionSchema.extend({
  fork: z.strictObject({ sourceKind: z.enum(BUDDY_FORK_SOURCE_KINDS), sourceName: z.string(), version: z.string() }).nullable(),
  asking: z.boolean(),
}) satisfies z.ZodType<BuddyListedSession>;

const upstreamMergeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("current"), version: z.string() }),
  z.strictObject({
    kind: z.literal("conflicts"),
    fromVersion: z.string(),
    toVersion: z.string(),
    digest: z.string(),
    conflicts: z
      .array(
        z.strictObject({
          path: z.string(),
          binary: z.boolean(),
          base: z.string().nullable(),
          ours: z.string().nullable(),
          theirs: z.string().nullable(),
        }),
      )
      .readonly(),
  }),
  z.strictObject({
    kind: z.literal("merged"),
    fromVersion: z.string(),
    toVersion: z.string(),
    snapshotId: snapshotIdSchema,
    handedToBuddy: z.array(z.string()).readonly(),
  }),
]) satisfies z.ZodType<BuddyUpstreamMerge>;

const historyFileCountSchema = z.int().nonnegative();

const historyPageSchema = z.strictObject({
  entries: z
    .array(
      z.strictObject({
        id: snapshotIdSchema,
        parentId: snapshotIdSchema.nullable(),
        createdAt: z.number(),
        kind: z.enum(BUDDY_SNAPSHOT_KINDS),
        author: z.enum(BUDDY_SNAPSHOT_AUTHORS),
        message: z.string(),
        files: z.strictObject({ added: historyFileCountSchema, changed: historyFileCountSchema, removed: historyFileCountSchema }),
      }),
    )
    .readonly(),
  next: snapshotIdSchema.nullable(),
}) satisfies z.ZodType<BuddyHistoryPage>;

const snapshotFileDiffSchema = z.strictObject({
  path: z.string(),
  change: z.enum(BUDDY_FILE_CHANGES),
  binary: z.boolean(),
  base: z.string().nullable(),
  head: z.string().nullable(),
}) satisfies z.ZodType<BuddySnapshotFileDiff>;

const approvalPinSchema = z.strictObject({ snapshotId: snapshotIdSchema, digest: z.string(), installedDigest: z.string().nullable() });

const proposalsPinSchema = z.strictObject({
  snapshotId: snapshotIdSchema,
  items: z.array(z.strictObject({ path: z.string(), digest: z.string() })).readonly(),
  installedDigest: z.string().nullable(),
});

// One schema per proposal kind's card view; a kind added to BUDDY_PROPOSAL_KINDS fails tsc here until it has one.
const proposalViewSchemas = {
  rule: buddyRuleProposalViewSchema,
  settings: z.array(z.strictObject({ section: buddySettingsSectionSchema, key: z.string(), before: jsonValueSchema, after: jsonValueSchema })).readonly(),
  connection: connectionDraftCheckSchema.options[0],
  instanceSettings: z.array(z.strictObject({ key: appSettingsSchema.keyof(), before: jsonValueSchema, after: jsonValueSchema })).readonly(),
} satisfies { readonly [K in BuddyProposalKind]: z.ZodType<BuddyProposalViews[K]> };

const proposalCardSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("rule"), path: z.string(), digest: z.string(), view: proposalViewSchemas.rule }),
  z.strictObject({ kind: z.literal("settings"), path: z.string(), digest: z.string(), view: proposalViewSchemas.settings }),
  z.strictObject({ kind: z.literal("connection"), path: z.string(), digest: z.string(), view: proposalViewSchemas.connection }),
  z.strictObject({ kind: z.literal("instanceSettings"), path: z.string(), digest: z.string(), view: proposalViewSchemas.instanceSettings }),
]);

const approvalSchema = z.strictObject({
  sessionId: typeIdSchema(ID_PREFIX.buddyBranch),
  pin: proposalsPinSchema,
  plugin: z
    .strictObject({
      pin: approvalPinSchema,
      review: strictTwin(pluginBundleReviewSchema),
      diffBase: z.enum(BUDDY_DIFF_BASES),
      files: z
        .array(z.strictObject({ path: z.string(), change: z.enum(BUDDY_FILE_CHANGES), before: z.string().nullable(), after: z.string().nullable() }))
        .readonly(),
      refusal: z.string().nullable(),
      testRun: z.boolean(),
    })
    .nullable(),
  proposals: z.array(proposalCardSchema).readonly(),
  issues: z.array(z.string()).readonly(),
  buddySays: z.string(),
}) satisfies z.ZodType<BuddyApproval>;

const appliedSchema = z.strictObject({
  plugin: strictTwin(pluginViewSchema).nullable(),
  applied: z.array(z.string()).readonly(),
}) satisfies z.ZodType<BuddyApplied>;

const draftsReviewSchema = z.strictObject({
  drafts: z.array(proposalCardSchema).readonly(),
  issues: z.array(z.string()).readonly(),
}) satisfies z.ZodType<BuddyDraftsReview>;

const contextViewSchema = z.strictObject({
  size: z.number(),
  window: z.number(),
  requested: z.number().nullable(),
  clampReason: z.string().nullable(),
  smallWindow: z.boolean(),
  fill: z.number().nullable(),
}) satisfies z.ZodType<BuddyContextView>;

const usageSchema = z.strictObject({
  tokensIn: z.number().nullable(),
  tokensOut: z.number().nullable(),
  costUsd: z.number().nullable(),
  costProvenance: tokenProvenanceSchema,
});

const loopEntrySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("user"), seq: z.number(), text: z.string() }),
  z.strictObject({
    kind: z.literal("assistant"),
    seq: z.number(),
    text: z.string(),
    reasoning: z.string(),
    calls: z.array(z.strictObject({ toolCallId: toolCallIdSchema, name: z.string(), arguments: z.string() })).readonly(),
    usage: usageSchema,
    restatement: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("tool"),
    seq: z.number(),
    toolCallId: toolCallIdSchema,
    name: z.string(),
    arguments: z.string(),
    result: z.string(),
    isError: z.boolean(),
    clipped: z.int().optional(),
    seen: z.array(z.string()).readonly(),
    asked: z.array(z.enum(BUDDY_HOST_COMMANDS)).readonly(),
    ran: z.array(z.enum(BUDDY_HOST_COMMANDS)).readonly(),
    checks: z.array(z.strictObject({ exitCode: z.int(), output: z.string() })).readonly(),
  }),
  z.strictObject({
    kind: z.literal("compaction"),
    seq: z.number(),
    summary: z.string(),
    openState: z.string(),
    throughSeq: z.number(),
    manual: z.boolean(),
    usage: usageSchema,
  }),
]) satisfies z.ZodType<BuddyTranscriptEntry>;

const sessionFileSchema = z.strictObject({ path: z.string(), size: z.int().nonnegative() }) satisfies z.ZodType<BuddySessionFile>;

const budgetUseSchema = z.strictObject({ used: z.int().nonnegative(), limit: z.int().positive() }) satisfies z.ZodType<PluginBudgetUse>;

const testRunBudgetsSchema = z.strictObject({
  workers: budgetUseSchema,
  queue: budgetUseSchema,
  run: z.strictObject({
    scriptCpuMs: z.int().positive(),
    scriptWallMs: z.int().positive(),
    devRunCpuMs: z.int().positive(),
    devRunWallMs: z.int().positive(),
  }),
}) satisfies z.ZodType<PluginOwnerBudgets>;

const buildSpendSchema = z.strictObject({ tokens: z.number().nonnegative(), costUsd: z.number().nonnegative().nullable() });

const budgetViewSchema = z.strictObject({
  connection: z
    .strictObject({
      connectionId: typeIdSchema(ID_PREFIX.userConnection),
      model: modelIdSchema,
      metered: z.boolean(),
      pricing: tokenPricingSchema.nullable(),
    })
    .nullable(),
  workspace: z
    .strictObject({
      sessionId: typeIdSchema(ID_PREFIX.buddyBranch),
      limit: z.strictObject({ tokens: z.int().positive().nullable(), usd: z.number().positive().nullable() }).nullable(),
      spent: z.strictObject({ tokens: z.number().nonnegative(), usd: z.number().nonnegative().nullable() }),
    })
    .nullable(),
  build: z
    .strictObject({
      workloadId: typeIdSchema(ID_PREFIX.workload),
      sessionId: typeIdSchema(ID_PREFIX.buddyBranch),
      spend: buildSpendSchema,
      turns: z.array(z.strictObject({ seq: z.int().positive(), spend: buildSpendSchema })).readonly(),
    })
    .nullable(),
}) satisfies z.ZodType<BuddyBudgetView>;

const memoryInputSchema = z.strictObject({ memoryId: typeIdSchema(ID_PREFIX.buddyMemory) });

export const buddyRouter = t.router({
  hatch: authedProcedure
    .input(buddyHatchFormSchema)
    .output(z.void())
    .mutation(({ ctx, input, signal }) => ctx.services.buddy.hatch({ principal: ctx.auth, form: input, signal: procedureSignal(signal) })),
  hatchModels: authedProcedure
    .output(z.array(typeIdSchema(ID_PREFIX.userConnection)).readonly())
    .query(({ ctx }) => ctx.services.buddy.hatchModels({ principal: ctx.auth })),
  companion: authedProcedure.output(buddyCompanionViewSchema).query(({ ctx }) => ctx.services.buddy.companion({ principal: ctx.auth })),
  greet: authedProcedure.output(buddyGreetingSchema).mutation(({ ctx }) => ctx.services.buddy.greet({ principal: ctx.auth })),
  feed: authedProcedure
    .input(buddyFeedInputSchema)
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.feed({ principal: ctx.auth, food: input.food })),
  play: authedProcedure.output(z.void()).mutation(({ ctx }) => ctx.services.buddy.play({ principal: ctx.auth })),
  listMemories: authedProcedure.output(z.array(buddyMemoryViewSchema).readonly()).query(({ ctx }) => ctx.services.buddy.listMemories({ principal: ctx.auth })),
  keepMemory: authedProcedure
    .input(memoryInputSchema)
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.keepMemory({ principal: ctx.auth, ...input })),
  forgetMemory: authedProcedure
    .input(memoryInputSchema)
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.forgetMemory({ principal: ctx.auth, ...input })),
  drawnPets: authedProcedure.output(z.array(buddyDrawnPetSchema).readonly()).query(({ ctx }) => ctx.services.buddy.drawnPets({ principal: ctx.auth })),
  hatchRun: authedProcedure.output(buddyHatchRunViewSchema.nullable()).query(({ ctx }) => ctx.services.buddy.hatchRun({ principal: ctx.auth })),
  draftHatchLock: authedProcedure
    .input(z.strictObject({ brief: z.string().trim().min(1).max(BUDDY_HATCH_BRIEF_MAX) }))
    .output(buddyHatchLockSchema)
    .mutation(({ ctx, input, signal }) => ctx.services.buddy.draftHatchLock({ principal: ctx.auth, brief: input.brief, signal: procedureSignal(signal) })),
  startHatch: authedProcedure
    .input(z.strictObject({ lock: buddyHatchLockSchema, symmetric: z.boolean() }))
    .output(buddyHatchRunViewSchema)
    .mutation(({ ctx, input }) => ctx.services.buddy.startHatch({ principal: ctx.auth, ...input })),
  drawHatchCanonical: authedProcedure
    .output(buddyHatchRunViewSchema)
    .mutation(({ ctx, signal }) => ctx.services.buddy.drawHatchCanonical({ principal: ctx.auth, signal: procedureSignal(signal) })),
  approveHatchCanonical: authedProcedure
    .input(z.strictObject({ canonicalAssetId: typeIdSchema(ID_PREFIX.asset) }))
    .output(buddyHatchRunViewSchema)
    .mutation(({ ctx, input }) => ctx.services.buddy.approveHatchCanonical({ principal: ctx.auth, canonicalAssetId: input.canonicalAssetId })),
  drawHatchRow: authedProcedure
    .input(z.strictObject({ row: z.enum(BUDDY_OWN_SHEET_ROWS) }))
    .output(buddyHatchRowDrawSchema)
    .mutation(({ ctx, input, signal }) => ctx.services.buddy.drawHatchRow({ principal: ctx.auth, row: input.row, signal: procedureSignal(signal) })),
  mirrorHatchRow: authedProcedure
    .input(z.strictObject({ row: buddyHatchMirrorRowSchema }))
    .output(buddyHatchRunViewSchema)
    .mutation(({ ctx, input }) => ctx.services.buddy.mirrorHatchRow({ principal: ctx.auth, row: input.row })),
  packHatch: authedProcedure.output(buddyHatchPackResultSchema).mutation(({ ctx }) => ctx.services.buddy.packHatch({ principal: ctx.auth })),
  setPet: authedProcedure
    .input(z.strictObject({ pet: buddyPetSchema }))
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.setPet({ principal: ctx.auth, pet: input.pet })),
  setMemoryOn: authedProcedure
    .input(z.strictObject({ on: z.boolean() }))
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.setMemoryOn({ principal: ctx.auth, on: input.on })),
  setGrants: authedProcedure
    .input(z.strictObject({ actions: z.array(agentActionSchema).readonly() }))
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.setGrants({ principal: ctx.auth, actions: input.actions })),
  grants: authedProcedure.output(z.array(agentActionSchema).readonly()).query(({ ctx }) => ctx.services.buddy.grants({ principal: ctx.auth })),
  delete: authedProcedure.output(z.void()).mutation(({ ctx }) => ctx.services.buddy.delete({ principal: ctx.auth })),
  startSession: authedProcedure
    .input(z.strictObject({ name: sessionNameSchema }))
    .output(sessionSchema)
    .mutation(({ ctx, input }) => ctx.services.buddy.startSession({ principal: ctx.auth, name: input.name })),
  listSessions: authedProcedure.output(z.array(listedSessionSchema).readonly()).query(({ ctx }) => ctx.services.buddy.listSessions({ principal: ctx.auth })),
  examples: authedProcedure.output(z.array(buddyExampleSchema).readonly()).query(({ ctx }) => ctx.services.buddy.examples({ principal: ctx.auth })),
  deleteSession: authedProcedure
    .input(sessionInputSchema)
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.deleteSession({ principal: ctx.auth, sessionId: input.sessionId })),
  forkPlugin: authedProcedure
    .input(
      z.strictObject({
        name: sessionNameSchema,
        source: z.discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("install"), pluginId: typeIdSchema(ID_PREFIX.plugin) }),
          z.strictObject({ kind: z.literal("showcase"), slug: pluginManifestSchema.shape.id }),
        ]),
      }),
    )
    .output(sessionSchema)
    .mutation(({ ctx, input }) => ctx.services.buddy.forkPlugin({ principal: ctx.auth, name: input.name, source: input.source })),
  mergeUpstream: authedProcedure
    .input(
      sessionInputSchema.extend({
        from: z.enum(BUDDY_MERGE_FROM).optional(),
        resolutions: z
          .strictObject({
            upstream: z.strictObject({ version: z.string(), digest: z.string() }),
            choices: z.array(z.strictObject({ path: z.string(), choice: z.enum(BUDDY_MERGE_CHOICES) })).readonly(),
          })
          .optional(),
      }),
    )
    .output(upstreamMergeSchema)
    .mutation(({ ctx, input }) =>
      ctx.services.buddy.mergeUpstream({
        principal: ctx.auth,
        sessionId: input.sessionId,
        ...(input.from === undefined ? {} : { from: input.from }),
        ...(input.resolutions === undefined ? {} : { resolutions: input.resolutions }),
      }),
    ),
  status: authedProcedure
    .output(z.strictObject({ enabled: z.boolean(), hatched: z.boolean(), on: z.boolean(), activity: z.enum(BUDDY_ACTIVITIES) }))
    .query(({ ctx }) => ctx.services.buddy.status({ principal: ctx.auth })),
  setOn: authedProcedure
    .input(z.strictObject({ on: z.boolean() }))
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.setOn({ principal: ctx.auth, on: input.on })),
  listProposals: authedProcedure.output(z.array(sessionSchema).readonly()).query(({ ctx }) => ctx.services.buddy.listProposals({ principal: ctx.auth })),
  reviewSession: authedProcedure
    .input(sessionInputSchema)
    .output(approvalSchema)
    .query(({ ctx, input, signal }) => ctx.services.buddy.reviewSession({ principal: ctx.auth, sessionId: input.sessionId, signal: procedureSignal(signal) })),
  installSession: authedProcedure
    .input(sessionInputSchema.extend({ pin: approvalPinSchema, enable: z.boolean() }))
    .output(strictTwin(pluginViewSchema))
    .mutation(({ ctx, input, signal }) =>
      ctx.services.buddy.installSession({
        principal: ctx.auth,
        sessionId: input.sessionId,
        pin: input.pin,
        enable: input.enable,
        signal: procedureSignal(signal),
      }),
    ),
  reviewDrafts: authedProcedure.output(draftsReviewSchema).query(({ ctx }) => ctx.services.buddy.reviewDrafts({ principal: ctx.auth })),
  applyDrafts: authedProcedure
    .input(automationRuleTimeZoneSchema.extend({ draftIds: z.array(typeIdSchema(ID_PREFIX.buddyDraft)).min(1) }))
    .output(appliedSchema)
    .mutation(({ ctx, input }) => ctx.services.buddy.applyDrafts({ principal: ctx.auth, draftIds: input.draftIds, timeZone: input.timeZone })),
  discardDrafts: authedProcedure
    .input(z.strictObject({ draftIds: z.array(typeIdSchema(ID_PREFIX.buddyDraft)).min(1) }))
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.discardDrafts({ principal: ctx.auth, draftIds: input.draftIds })),
  applyProposals: authedProcedure
    .input(automationRuleTimeZoneSchema.extend({ sessionId: typeIdSchema(ID_PREFIX.buddyBranch), pin: proposalsPinSchema, items: z.array(z.string()).min(1) }))
    .output(appliedSchema)
    .mutation(({ ctx, input, signal }) =>
      ctx.services.buddy.applyProposals({
        principal: ctx.auth,
        sessionId: input.sessionId,
        pin: input.pin,
        items: input.items,
        timeZone: input.timeZone,
        signal: procedureSignal(signal),
      }),
    ),
  discardProposals: authedProcedure
    .input(z.strictObject({ sessionId: typeIdSchema(ID_PREFIX.buddyBranch), pin: proposalsPinSchema, items: z.array(z.string()).min(1) }))
    .output(z.void())
    .mutation(({ ctx, input, signal }) =>
      ctx.services.buddy.discardProposals({
        principal: ctx.auth,
        sessionId: input.sessionId,
        pin: input.pin,
        items: input.items,
        signal: procedureSignal(signal),
      }),
    ),
  context: authedProcedure
    .input(z.strictObject({ sessionId: typeIdSchema(ID_PREFIX.buddyBranch).optional() }))
    .output(contextViewSchema)
    .query(({ ctx, input }) => ctx.services.buddy.context({ principal: ctx.auth, ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }) })),
  setContextSize: authedProcedure
    .input(z.strictObject({ tokens: z.int().positive().nullable() }))
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.setContextSize({ principal: ctx.auth, tokens: input.tokens })),
  send: authedProcedure
    .input(sessionInputSchema.extend({ text: buddyBuildWorkloadParams.shape.text }))
    .output(workloadRefSchema)
    .mutation(({ ctx, input }) => ctx.services.buddy.send({ principal: ctx.auth, sessionId: input.sessionId, text: input.text })),
  setLimit: authedProcedure
    .input(sessionInputSchema.extend({ limit: buddyLimitSchema.nullable() }))
    .output(workloadRefSchema.nullable())
    .mutation(({ ctx, input }) => ctx.services.buddy.setLimit({ principal: ctx.auth, sessionId: input.sessionId, limit: input.limit })),
  chat: authedProcedure
    .input(z.strictObject({ text: z.string().min(1) }))
    .output(z.strictObject({ reply: z.string() }))
    .mutation(({ ctx, input, signal }) => ctx.services.buddy.chat({ principal: ctx.auth, text: input.text, signal: procedureSignal(signal) })),
  chatTranscript: authedProcedure.output(z.array(loopEntrySchema).readonly()).query(({ ctx }) => ctx.services.buddy.chatTranscript({ principal: ctx.auth })),
  compact: authedProcedure
    .input(sessionInputSchema)
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.compact({ principal: ctx.auth, sessionId: input.sessionId })),
  transcript: authedProcedure
    .input(sessionInputSchema)
    .output(z.array(loopEntrySchema).readonly())
    .query(({ ctx, input }) => ctx.services.buddy.transcript({ principal: ctx.auth, sessionId: input.sessionId })),
  // The owner's build trace: the loop's steps, its commands and refusals, and each step's provider request
  // and reply. The route is authed and the verdict is `isOwner` — asked in the VERB, which every caller goes through, so
  // there is one gate and not two spellings of it. Never an `/api/_debug` route: this is the product's own read of its
  // own familiar, not a box diagnostic.
  trace: authedProcedure
    .input(buddyTraceInputSchema)
    .output(buddyTraceReadSchema)
    .query(({ ctx, input }) =>
      ctx.services.buddy.trace({
        principal: ctx.auth,
        workloadId: input.workloadId,
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      }),
    ),
  // The caller's own hatch trace: every rule fire their hatches raised, newest first. Authed and scoped to the
  // caller — a hatch is any user's act, so this read needs no owner role and accepts no other user's id. The input is
  // optional for the reason `chat.countChats`'s is: every field has a default, so a no-argument call is a valid read.
  hatchTrace: authedProcedure
    .input(buddyHatchTraceInputSchema.optional())
    .output(buddyHatchTraceReadSchema)
    .query(({ ctx, input }) =>
      ctx.services.buddy.hatchTrace({
        principal: ctx.auth,
        ...(input?.limit === undefined ? {} : { limit: input.limit }),
      }),
    ),
  sessionFiles: authedProcedure
    .input(sessionInputSchema)
    .output(z.array(sessionFileSchema).readonly())
    .query(({ ctx, input }) => ctx.services.buddy.sessionFiles({ principal: ctx.auth, sessionId: input.sessionId })),
  sessionHistory: authedProcedure
    // `cursor` is the name tRPC's infinite queries page by: the previous page's `next`, and null on the first page.
    .input(sessionInputSchema.extend({ cursor: snapshotIdSchema.nullish(), ...pageDirectionShape }))
    .output(historyPageSchema)
    .query(({ ctx, input }) =>
      ctx.services.buddy.sessionHistory({
        principal: ctx.auth,
        sessionId: input.sessionId,
        ...(input.cursor === undefined || input.cursor === null ? {} : { from: input.cursor }),
      }),
    ),
  snapshotDiff: authedProcedure
    .input(sessionInputSchema.extend({ snapshotId: snapshotIdSchema, against: snapshotIdSchema.optional() }))
    .output(z.array(snapshotFileDiffSchema).readonly())
    .query(({ ctx, input }) =>
      ctx.services.buddy.snapshotDiff({
        principal: ctx.auth,
        sessionId: input.sessionId,
        snapshotId: input.snapshotId,
        ...(input.against === undefined ? {} : { against: input.against }),
      }),
    ),
  restoreSnapshot: authedProcedure
    .input(sessionInputSchema.extend({ snapshotId: snapshotIdSchema }))
    .output(z.strictObject({ snapshotId: snapshotIdSchema }))
    .mutation(({ ctx, input }) => ctx.services.buddy.restoreSnapshot({ principal: ctx.auth, sessionId: input.sessionId, snapshotId: input.snapshotId })),
  testRunBudgets: authedProcedure.output(testRunBudgetsSchema).query(({ ctx }) => ctx.services.buddy.testRunBudgets({ principal: ctx.auth })),
  budget: authedProcedure
    .input(z.strictObject({ sessionId: typeIdSchema(ID_PREFIX.buddyBranch).optional() }))
    .output(budgetViewSchema)
    .query(({ ctx, input, signal }) =>
      ctx.services.buddy.budget({
        principal: ctx.auth,
        ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
        signal: procedureSignal(signal),
      }),
    ),
});
