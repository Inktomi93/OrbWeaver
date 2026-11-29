// transport/trpc/routers/buddy — the buddy surface (D60). authed; every procedure acts for its caller only, so it
// takes no target user. Thin: `ctx.services.buddy.<verb>`. The workbench run has no procedure: the buddy's loop is
// its caller, never a user's request.

import { agentActionSchema } from "@orb/contracts/identity";
import { pluginManifestSchema, pluginViewSchema } from "@orb/contracts/plugin";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { strictTwin } from "@orb/kit/zod-schema";
import { z } from "zod";
import type { BuddySession, BuddyUpstreamMerge } from "#domain/buddy";
import { BUDDY_MERGE_CHOICES, BUDDY_SESSION_NAME_MAX } from "#domain/buddy";
import { authedProcedure, t } from "../trpc.ts";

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

const upstreamMergeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("current"), version: z.string() }),
  z.strictObject({
    kind: z.literal("conflicts"),
    fromVersion: z.string(),
    toVersion: z.string(),
    digest: z.string(),
    conflicts: z.array(z.string()).readonly(),
  }),
  z.strictObject({
    kind: z.literal("merged"),
    fromVersion: z.string(),
    toVersion: z.string(),
    snapshotId: snapshotIdSchema,
    handedToBuddy: z.array(z.string()).readonly(),
  }),
]) satisfies z.ZodType<BuddyUpstreamMerge>;

export const buddyRouter = t.router({
  hatch: authedProcedure.output(z.void()).mutation(({ ctx }) => ctx.services.buddy.hatch({ principal: ctx.auth })),
  setGrants: authedProcedure
    .input(z.strictObject({ actions: z.array(agentActionSchema).readonly() }))
    .output(z.void())
    .mutation(({ ctx, input }) => ctx.services.buddy.setGrants({ principal: ctx.auth, actions: input.actions })),
  delete: authedProcedure.output(z.void()).mutation(({ ctx }) => ctx.services.buddy.delete({ principal: ctx.auth })),
  startSession: authedProcedure
    .input(z.strictObject({ name: sessionNameSchema }))
    .output(sessionSchema)
    .mutation(({ ctx, input }) => ctx.services.buddy.startSession({ principal: ctx.auth, name: input.name })),
  listSessions: authedProcedure.output(z.array(sessionSchema).readonly()).query(({ ctx }) => ctx.services.buddy.listSessions({ principal: ctx.auth })),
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
        ...(input.resolutions === undefined ? {} : { resolutions: input.resolutions }),
      }),
    ),
  installSession: authedProcedure
    .input(sessionInputSchema)
    .output(strictTwin(pluginViewSchema))
    .mutation(({ ctx, input }) => ctx.services.buddy.installSession({ principal: ctx.auth, sessionId: input.sessionId })),
});
