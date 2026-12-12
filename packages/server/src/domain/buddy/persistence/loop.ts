// domain/buddy/persistence/loop — the session record (D366): one row per entry, ordered by `seq` within its session.
// Every read and write names the owner and the session, so another user's or another session's entries never read.
// The record is append-only: trimming and compaction change only the copy a step sends, never these rows. A session's
// entries go with its branch through the foreign-key cascade, and with its owner through the purge.

import { BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import { chatReasoningPartSchema, tokenProvenanceSchema, toolCallIdSchema } from "@orb/contracts/chat";
import type { BuddyDb } from "@orb/db";
import { buddyLoopEntries } from "@orb/db/buddy-schema";
import type { BuddyBranchId, UserId } from "@orb/kit/ids";
import { jsonValueSchema } from "@orb/kit/json";
import { HOST_COMMANDS } from "@orb/workbench";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { BuddyLoopEntry, BuddyLoopEntryWrite } from "../contract/loop.ts";
import type { WorkspaceOwner } from "./workspace.ts";

// A row written before cost provenance was recorded reads as `unrecorded`.
const usageSchema = z.strictObject({
  tokensIn: z.number().nullable(),
  tokensOut: z.number().nullable(),
  costUsd: z.number().nullable(),
  costProvenance: tokenProvenanceSchema.default("unrecorded"),
});

// A call's OpenRouter provenance is the stored reasoning part's, so both rows read it through one schema.
const openRouterProvenanceSchema = chatReasoningPartSchema.shape.meta.unwrap().shape.openrouter;

// Strip mode: a row a later build wrote with an extra field still reads.
const bodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user"), text: z.string() }).strip(),
  z
    .object({
      kind: z.literal("assistant"),
      text: z.string(),
      reasoning: z.array(chatReasoningPartSchema).readonly(),
      calls: z
        .array(
          z
            .object({
              toolCallId: toolCallIdSchema,
              name: z.string(),
              arguments: z.string(),
              thoughtSignature: z.string().optional(),
              openrouter: openRouterProvenanceSchema,
            })
            .strip(),
        )
        .readonly(),
      usage: usageSchema,
      restatement: z.boolean(),
    })
    .strip(),
  z
    .object({
      kind: z.literal("tool"),
      toolCallId: toolCallIdSchema,
      name: z.string(),
      arguments: z.string(),
      result: z.string(),
      isError: z.boolean(),
      // Entries stored before the field existed hold none: their result was stored whole.
      clipped: z.int().optional(),
      seen: z.array(z.string()).readonly(),
      asked: z.array(z.enum(HOST_COMMANDS)).readonly(),
      // Entries stored before the field existed hold none: they read as runs that never reached the plugin host.
      ran: z.array(z.enum(HOST_COMMANDS)).readonly().default([]),
      checks: z.array(z.object({ exitCode: z.int(), output: z.string() }).strip()).readonly(),
    })
    .strip(),
  z
    .object({ kind: z.literal("compaction"), summary: z.string(), openState: z.string(), throughSeq: z.number(), manual: z.boolean(), usage: usageSchema })
    .strip(),
  z.object({ kind: z.literal("compaction-refused"), manual: z.boolean(), usage: usageSchema }).strip(),
  z.object({ kind: z.literal("reaction"), usage: usageSchema }).strip(),
]);

/** Whether a body is one every reader parses. A restore checks each carried body through it, so no row it writes is one a
 *  later read would refuse. */
export function isReadableLoopEntryBody(body: unknown): boolean {
  return bodySchema.safeParse(body).success;
}

export interface LoopScope {
  readonly ownerUserId: UserId;
  readonly branchId: BuddyBranchId;
}

/** The session's whole record, in order. */
export async function selectLoopEntries(db: BuddyDb, scope: LoopScope): Promise<readonly BuddyLoopEntry[]> {
  const rows = await db
    .select({ seq: buddyLoopEntries.seq, body: buddyLoopEntries.body })
    .from(buddyLoopEntries)
    .where(and(eq(buddyLoopEntries.ownerUserId, scope.ownerUserId), eq(buddyLoopEntries.branchId, scope.branchId)))
    .orderBy(asc(buddyLoopEntries.seq));
  return rows.map((row): BuddyLoopEntry => ({ ...parseLoopEntryBody(row.body), seq: row.seq }));
}

// The rows a backward walk for the newest assistant step reads at a time. Only compaction entries are walked past, and
// a session rarely holds more than one in a row.
const ASK_WALK_PAGE = 4;

/** Whether the session's newest assistant step holds the buddy's structured ask with no tool entry answering it: the
 *  build that made the call is waiting on its user. Read from the record, so a restart, another tab and the
 *  rail all see the same wait. A compaction only shortens what a step sends, so the walk steps past it; a `user` entry
 *  newer than any step is a new message, which closes the question. A backend that runs the tool rounds itself stores
 *  its step only when the turn ends, so the live half in `verbs/agent-tools.ts` carries that wire's wait. */
export async function sessionAsks(db: BuddyDb, scope: LoopScope): Promise<boolean> {
  // Every tool entry the walk passes is newer than any step a later page holds, so the answers accumulate across pages:
  // compaction entries can fill a whole page between a step and its answers.
  const answered = new Set<string>();
  for (let offset = 0; ; offset += ASK_WALK_PAGE) {
    const entries = await askWalkPage(db, scope, offset);
    if (entries.length === 0) {
      return false;
    }
    const user = entries.findIndex((entry) => entry.kind === "user");
    const step = entries.findIndex((entry) => entry.kind === "assistant");
    // A user's new message newer than any step is a build that moved on, which closes the question.
    if (user >= 0 && (step < 0 || user < step)) {
      return false;
    }
    addAnswers(answered, entries.slice(0, step < 0 ? entries.length : step));
    const asking = entries[step];
    if (asking !== undefined) {
      return asking.kind === "assistant" && asking.calls.some((call) => call.name === BUDDY_ASK_TOOL && !answered.has(call.toolCallId));
    }
    if (entries.length < ASK_WALK_PAGE) {
      return false;
    }
  }
}

// One page of the unanswered-ask walk, newest first.
async function askWalkPage(db: BuddyDb, scope: LoopScope, offset: number): Promise<readonly BuddyLoopEntryWrite[]> {
  const rows = await db
    .select({ body: buddyLoopEntries.body })
    .from(buddyLoopEntries)
    .where(and(eq(buddyLoopEntries.ownerUserId, scope.ownerUserId), eq(buddyLoopEntries.branchId, scope.branchId)))
    .orderBy(desc(buddyLoopEntries.seq))
    .limit(ASK_WALK_PAGE)
    .offset(offset);
  return rows.map((row) => parseLoopEntryBody(row.body));
}

// The call ids `entries` answer: every tool entry among them.
function addAnswers(answered: Set<string>, entries: readonly BuddyLoopEntryWrite[]): void {
  for (const entry of entries) {
    if (entry.kind === "tool") {
      answered.add(entry.toolCallId);
    }
  }
}

/** Whether a session waits on its user's answer: the record's unanswered ask, or a running build holding a published
 *  pending ask. The live half is not a duplicate of the walk — a backend that runs its own tool rounds stores its step
 *  only when the turn ends, so the record cannot show that wire's question while the build waits on it. It reads the
 *  one field it needs off the runs map, so persistence never depends on the live-run shape a verb owns. */
export async function sessionWaits(db: BuddyDb, runs: ReadonlyMap<string, { readonly pendingAsk: unknown }>, scope: LoopScope): Promise<boolean> {
  return runs.get(scope.branchId)?.pendingAsk !== undefined || (await sessionAsks(db, scope));
}

/** Append `entries` after the session's last one, in one batch. One loop runs per session at a time, so the next
 *  sequence number read here is not raced. */
export async function appendLoopEntries(
  db: BuddyDb,
  session: { readonly owner: WorkspaceOwner; readonly branchId: BuddyBranchId },
  entries: readonly BuddyLoopEntryWrite[],
  at: number,
): Promise<readonly BuddyLoopEntry[]> {
  const { owner, branchId } = session;
  if (entries.length === 0) {
    return [];
  }
  const last = await db
    .select({ seq: buddyLoopEntries.seq })
    .from(buddyLoopEntries)
    .where(and(eq(buddyLoopEntries.ownerUserId, owner.ownerUserId), eq(buddyLoopEntries.branchId, branchId)))
    .orderBy(desc(buddyLoopEntries.seq))
    .limit(1);
  const first = (last.at(0)?.seq ?? 0) + 1;
  const written = entries.map((entry, index): BuddyLoopEntry => ({ ...entry, seq: first + index }));
  await db
    .insert(buddyLoopEntries)
    .values(written.map(({ seq, ...body }) => ({ ...owner, branchId, seq, body: jsonValueSchema.parse(loopEntryBody(body)), createdAt: at })));
  return written;
}

/** A stored body as its reader parses it. A row this build cannot read is a defect in the writer, so it throws. */
export function parseLoopEntryBody(body: unknown): z.infer<typeof bodySchema> {
  return bodySchema.parse(body);
}

/** An entry's stored body: the shape every reader parses, checked before it is written. */
export function loopEntryBody(entry: BuddyLoopEntryWrite): z.infer<typeof bodySchema> {
  return bodySchema.parse(entry);
}
