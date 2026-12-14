// domain/buddy/substrate/proposals — what a session's proposal files and the chat-area drafts share on the way to the
// user (D364): the host-rendered card of each kind, the kind's grant re-read at approval, and the apply through the
// kind's op. A file and a draft of one kind therefore show, gate and apply the same way.

import type { BuddyHumanReach, BuddyProposalItemOf, BuddyProposalKind } from "@orb/contracts/buddy";
import { BUDDY_PROPOSAL_DEFS } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { agentRefusalLabel, GLOBAL_ACTIONS } from "@orb/contracts/identity";
import { DomainOperationError } from "@orb/kit/errors";
import type { UserId } from "@orb/kit/ids";
import type { IanaTimeZone } from "@orb/kit/time";
import type { AgentStanding } from "#src/ports/guards.ts";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyProposalCard, BuddyViewRefusal } from "../contract/fork.ts";
import type { BuddyContext } from "../contract/service.ts";
import { readAgentStanding } from "./agent.ts";

/** An approval refused for its own content: the kind's grant is gone, or the item no longer parses. */
export const approvalRefused = (detail: string): DomainOperationError => new DomainOperationError(BUDDY_OP_CODES.approvalRefused, detail);

type ItemOf<K extends BuddyProposalKind> = { readonly [P in BuddyProposalKind]: BuddyProposalItemOf<P> }[K];

/** A card, or the issues that keep an item off the cards. */
export type BuddyCardOrIssues = { readonly card: BuddyProposalCard } | { readonly issues: readonly string[] };

/** Builds each kind's card at its own kind. */
export type BuddyCardBuilders = { readonly [K in BuddyProposalKind]: (item: BuddyProposalItemOf<K>, digest: string) => Promise<BuddyCardOrIssues> };

// A kind's view as a card, or the item's issues when the view refuses it at this review.
const shown = <V>(item: { readonly path: string }, view: V | BuddyViewRefusal, card: (view: V) => BuddyProposalCard): BuddyCardOrIssues =>
  isRefusal(view) ? { issues: view.refusedBecause.map((reason) => `${item.path}: ${reason}`) } : { card: card(view) };

const isRefusal = (view: unknown): view is BuddyViewRefusal => typeof view === "object" && view !== null && Object.hasOwn(view, "refusedBecause");

// One row per kind; a kind added to BUDDY_PROPOSAL_KINDS fails tsc here until it has one.
export const cardBuilders = (ctx: BuddyContext, principal: Principal): BuddyCardBuilders => ({
  rule: async (item, digest) =>
    shown(item, await ctx.proposalOps.rule.view(principal, item.value), (view) => ({ kind: item.kind, path: item.path, digest, view })),
  settings: async (item, digest) =>
    shown(item, await ctx.proposalOps.settings.view(principal, item.value), (view) => ({ kind: item.kind, path: item.path, digest, view })),
  connection: async (item, digest) =>
    shown(item, await ctx.proposalOps.connection.view(principal, item.value), (view) => ({ kind: item.kind, path: item.path, digest, view })),
  instanceSettings: async (item, digest) =>
    shown(item, await ctx.proposalOps.instanceSettings.view(principal, item.value), (view) => ({ kind: item.kind, path: item.path, digest, view })),
});

/** The global actions the authorization kernel allows the human `principal` now: what a role-following kind parses
 *  against. Read at each parse, never kept, so a role change between a draft and its approval reaches the approval. */
export const humanReach = (ctx: Pick<BuddyContext, "allowsGlobal">, principal: Principal): BuddyHumanReach =>
  new Set(GLOBAL_ACTIONS.filter((action) => ctx.allowsGlobal(principal, action)));

export const cardOf = <K extends BuddyProposalKind>(builders: BuddyCardBuilders, item: ItemOf<K>, digest: string): Promise<BuddyCardOrIssues> =>
  builders[item.kind](item, digest);

/** Apply one item through its kind's op, as the user's own act. */
export const applyItem = <K extends BuddyProposalKind>(ctx: BuddyContext, principal: Principal, timeZone: IanaTimeZone, item: ItemOf<K>): Promise<void> =>
  ctx.proposalOps[item.kind].apply(principal, item.value, timeZone);

/** Whether the caller still holds an install with `slug`, for {@link holdsProposal}. The plugin domain's owner-scoped
 *  log read answers `null` exactly when the caller holds no install with that slug. */
export const holdsInstallOf =
  (ctx: BuddyContext, caller: Principal) =>
  async (slug: string): Promise<boolean> =>
    (await ctx.readPluginLog(caller, slug)) !== null;

/** The agent whose standing a grant check reads, with its grants read at this moment. */
export interface KindGrantReader {
  readonly agentUserId: UserId;
  readonly ownerUserId: UserId;
  readonly grants: Promise<AgentStanding["grants"]>;
}

/** Each kind whose grant is gone, with the refusal naming its action, over the agent's standing read now. */
export async function kindRefusals(
  ctx: BuddyContext,
  agent: KindGrantReader,
  kinds: Iterable<BuddyProposalKind>,
): Promise<ReadonlyMap<BuddyProposalKind, string>> {
  const standing = await readAgentStanding(ctx, agent.agentUserId, agent.ownerUserId, agent.grants);
  const refused = new Map<BuddyProposalKind, string>();
  for (const kind of new Set(kinds)) {
    const action = BUDDY_PROPOSAL_DEFS[kind].action;
    const verdict = ctx.canAgent(standing, action);
    if (!verdict.allowed) {
      refused.set(kind, agentRefusalLabel(verdict.refusal, action));
    }
  }
  return refused;
}

/** Refuse, by the action's name, the first kind whose grant is gone. */
export async function requireKindGrants(ctx: BuddyContext, agent: KindGrantReader, kinds: Iterable<BuddyProposalKind>): Promise<void> {
  const [refusal] = (await kindRefusals(ctx, agent, kinds)).values();
  if (refusal !== undefined) {
    throw approvalRefused(refusal);
  }
}
