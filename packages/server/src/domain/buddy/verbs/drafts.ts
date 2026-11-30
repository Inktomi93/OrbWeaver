// verbs: writeDraft, reviewDrafts and applyDrafts — the buddy's chat-area drafts (D364). The chat area has no
// workspace, so a draft waits as one buddy-database row instead of a proposal file.
//
// THE HOST PARSES BEFORE IT STORES. writeDraft is a host op a chat-area tool calls: it re-reads the kind's grant, runs
// the kind's own parse and then the kind's card view, which runs the applying door's own checks for the human, and
// stores only a value both admit, so a draft the schema or the door refuses never reaches a card. The row
// is immutable, so it is its own pin. applyDrafts parses each row again, re-reads each kind's grant, applies through the
// same per-kind op a proposal file uses, and deletes what it applied. The buddy never reaches reviewDrafts or
// applyDrafts; both are the user's doors.

import type { BuddyHumanReach, BuddyProposalItem, BuddyProposalKind } from "@orb/contracts/buddy";
import { BUDDY_PROPOSAL_DEFS } from "@orb/contracts/buddy";
import { agentRefusalLabel } from "@orb/contracts/identity";
import { DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddyDraftId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema, UnreadableJsonText } from "@orb/kit/json";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyApplied, BuddyDraftsReview, BuddyProposalCard, WrittenBuddyDraft } from "../contract/fork.ts";
import type { ApplyBuddyDraftsParams, DiscardBuddyDraftsParams, ListBuddySessionsParams, WriteBuddyDraftParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import type { StoredBuddyDraft } from "../persistence/drafts.ts";
import { deleteDrafts, insertDraft, selectDrafts } from "../persistence/drafts.ts";
import { selectAgentGrants } from "../persistence/grants.ts";
import { readAgentStanding, requireCallerAgent } from "../substrate/agent.ts";
import { applyItem, approvalRefused, cardBuilders, cardOf, humanReach, kindRefusals, requireKindGrants } from "../substrate/proposals.ts";
import { blobHash } from "../substrate/workspace.ts";

const DRAFT_TEXT = new TextEncoder();
// What a refused write names its draft by: it has no id until it is stored.
const DRAFT_LABEL = "draft";

// The digest a draft card carries: the hex SHA-256 of its stored value as JSON text.
const draftDigest = (value: JsonValue): string => blobHash(DRAFT_TEXT.encode(JSON.stringify(value)));

// A stored draft as its kind's item with its digest for a human with `reach`, or the issues that keep it off the cards.
function draftItem(
  draft: StoredBuddyDraft,
  reach: BuddyHumanReach,
): { readonly item: BuddyProposalItem; readonly digest: string } | { readonly issues: readonly string[] } {
  if (draft.value instanceof UnreadableJsonText) {
    return { issues: [`${draft.id}: not valid JSON`] };
  }
  const parsed = BUDDY_PROPOSAL_DEFS[draft.kind].parse(draft.id, draft.value, reach);
  return parsed.ok ? { item: parsed.value, digest: draftDigest(draft.value) } : { issues: parsed.issues };
}

export function createDraftVerbs(ctx: BuddyContext): Pick<BuddyService, "writeDraft" | "reviewDrafts" | "applyDrafts" | "discardDrafts"> {
  return {
    writeDraft: async ({ principal, kind, value }: WriteBuddyDraftParams): Promise<WrittenBuddyDraft> => {
      const ownerUserId = principal.userId;
      const agentUserId = await requireCallerAgent(ctx, ownerUserId);
      const action = BUDDY_PROPOSAL_DEFS[kind].action;
      const verdict = ctx.canAgent(await readAgentStanding(ctx, agentUserId, ownerUserId, selectAgentGrants(ctx.db, agentUserId)), action);
      if (!verdict.allowed) {
        return { kind: "refused", issues: [agentRefusalLabel(verdict.refusal, action)] };
      }
      const id: BuddyDraftId = ctx.idSource.typeId(ID_PREFIX.buddyDraft);
      const parsed = BUDDY_PROPOSAL_DEFS[kind].parse(DRAFT_LABEL, value, humanReach(ctx, principal));
      if (!parsed.ok) {
        return { kind: "refused", issues: parsed.issues };
      }
      const stored = jsonValueSchema.parse(value);
      const shown = await cardOf(cardBuilders(ctx, principal), parsed.value, draftDigest(stored));
      if ("issues" in shown) {
        return { kind: "refused", issues: shown.issues };
      }
      await insertDraft(ctx.buddyDb, { ownerUserId, agentUserId }, { id, kind, value: stored, at: ctx.now() });
      return { kind: "stored", draftId: id };
    },

    reviewDrafts: async ({ principal }: ListBuddySessionsParams): Promise<BuddyDraftsReview> => {
      const ownerUserId = principal.userId;
      const agentUserId = await requireCallerAgent(ctx, ownerUserId);
      const stored = await selectDrafts(ctx.buddyDb, ownerUserId);
      // A draft whose kind lost its grant would only be refused at approval, so it is an issue, never a card.
      const refused = await kindRefusals(
        ctx,
        { agentUserId, ownerUserId, grants: selectAgentGrants(ctx.db, agentUserId) },
        stored.map((draft) => draft.kind),
      );
      const builders = cardBuilders(ctx, principal);
      const reach = humanReach(ctx, principal);
      const drafts: BuddyProposalCard[] = [];
      const issues: string[] = [];
      for (const draft of stored) {
        const read = draftItem(draft, reach);
        const refusal = refused.get(draft.kind);
        if ("issues" in read) {
          issues.push(...read.issues);
        } else if (refusal !== undefined) {
          issues.push(`${draft.id}: ${refusal}`);
        } else {
          const shown = await cardOf(builders, read.item, read.digest);
          if ("card" in shown) {
            drafts.push(shown.card);
          } else {
            issues.push(...shown.issues);
          }
        }
      }
      return { drafts, issues };
    },

    applyDrafts: async ({ principal, draftIds, timeZone }: ApplyBuddyDraftsParams): Promise<BuddyApplied> => {
      const ownerUserId = principal.userId;
      const agentUserId = await requireCallerAgent(ctx, ownerUserId);
      const wanted = [...new Set(draftIds)];
      const stored = await selectDrafts(ctx.buddyDb, ownerUserId, wanted);
      if (stored.length !== wanted.length) {
        throw new DomainOperationError(BUDDY_OP_CODES.approvalStale, "a draft you approved is no longer waiting; review your drafts again");
      }
      const items: BuddyProposalItem[] = [];
      const reach = humanReach(ctx, principal);
      for (const draft of stored) {
        const read = draftItem(draft, reach);
        if ("issues" in read) {
          throw approvalRefused(`your familiar's draft no longer passes its check:\n${read.issues.join("\n")}`);
        }
        items.push(read.item);
      }
      await requireKindGrants(
        ctx,
        { agentUserId, ownerUserId, grants: selectAgentGrants(ctx.db, agentUserId) },
        items.map((item): BuddyProposalKind => item.kind),
      );
      const applied: BuddyDraftId[] = [];
      try {
        for (const [index, item] of items.entries()) {
          await applyItem(ctx, principal, timeZone, item);
          const draft = stored[index];
          if (draft !== undefined) {
            applied.push(draft.id);
          }
        }
      } finally {
        await deleteDrafts(ctx.buddyDb, ownerUserId, applied);
      }
      return { plugin: null, applied };
    },

    discardDrafts: async ({ principal, draftIds }: DiscardBuddyDraftsParams): Promise<void> => {
      const ownerUserId = principal.userId;
      await requireCallerAgent(ctx, ownerUserId);
      const wanted = [...new Set(draftIds)];
      const waiting = new Set((await selectDrafts(ctx.buddyDb, ownerUserId, wanted)).map((draft) => draft.id));
      // selectDrafts reads the caller's rows only, so another user's draft is missing here exactly as an absent one is.
      const missing = wanted.find((id) => !waiting.has(id));
      if (missing !== undefined) {
        throw new DomainNotFoundError(notFoundIdRef("buddy_draft", missing));
      }
      await deleteDrafts(ctx.buddyDb, ownerUserId, wanted);
    },
  };
}
