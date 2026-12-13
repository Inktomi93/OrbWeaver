// domain/automation/guard — the rule-authority chokepoint (the agents guard.ts precedent). A rule's authority
// follows its SCOPE, and there are exactly two:
//   • CHAT-SCOPED (`chat_id` set) — rule authoring IS room-host authority: `can(principal, "host",
//     {kind:"chat", membership})` over the chat's PRESENT membership (never a bare `role === 'host'` — that lives
//     inside `can()`). A non-member collapses to a leak-free not-found; a member-who-is-not-host is a KNOWN
//     existence, so `can()`'s DomainForbiddenError (→ FORBIDDEN) propagates.
//   • OWNER-GLOBAL (`chat_id IS NULL`, C5) — there is no room, so there is no roster and `can()` has no
//     resource to decide over. The authority is the AUTHOR THEMSELVES, which is the axis the D18 single-owned
//     planes already use (`global_variables`, `fetchOwned`): the caller must BE the rule's owner. This
//     invents no permission kind (the committed spec's authority law), it cites the one that exists.
//
// A NON-OWNER'S GLOBAL RULE COLLAPSES TO NOT-FOUND, not FORBIDDEN, and the asymmetry with the chat arm is
// deliberate rather than an inconsistency: a chat rule's existence is already known to every member of its
// room (they can see the room), so refusing them by FORBIDDEN leaks nothing. An owner-global rule is visible
// to exactly one person, so "that rule is not yours" and "that rule does not exist" must be indistinguishable
// or the id becomes an existence oracle over another user's private lane.
//
// The standing predicates below are the ONE "does this user still hold host on this chat" check and the ONE "does
// this ask's actor still stand" check, which the dispatch gate, the confirm re-check and the void sweep share.
// Three planes ask the host question and must not answer it differently: the dispatch gate (a rule fires only
// while its AUTHOR still holds host), the confirm re-check of a RULE ask, and the sweep. A second spelling is
// how one of them ends up comparing `role === "host"` itself, which is precisely what `can()` exists to prevent.
//
// Fail-CLOSED on every uncertainty: no such user, not a present member, or a `can()` refusal. The two authority
// predicates answer `null` there, and the author as an `AdmittedFunder` when they hold; the ask check answers false.
//
// A disabled account stands nowhere (owner-ruled: a disabled human is treated exactly like a departed one). Its
// chat rules stop firing and its asks stop executing, so nothing a member does in its room spends its
// connections. Its own requests cannot arrive (no session), so this read is the only gate its rules meet.

import type { Principal } from "@orb/contracts/identity";
import { admitFunder } from "@orb/contracts/identity";
import { DomainForbiddenError } from "@orb/kit/errors";
import type { AdmittedFunder, AutomationRuleId, ChatId, UserId } from "@orb/kit/ids";
import { AutomationChatNotFoundError, RuleNotFoundError } from "./contract/errors.ts";
import type { AuthorityDeps, PendingSuggestion } from "./contract/ops.ts";
import type { AutomationContext } from "./contract/service.ts";
import { loadMembershipInstance } from "./persistence/ask-standing.ts";
import { loadCallerRole } from "./persistence/canon-reads.ts";
import { selectRuleRow } from "./persistence/rules.ts";

type GuardCtx = Pick<AutomationContext, "db" | "can">;

type RuleRow = NonNullable<Awaited<ReturnType<typeof selectRuleRow>>>;
/** A rule the guard has proven chat-scoped — `chatId` is narrowed non-null so callers read it without a
 *  redundant guard. */
type ChatScopedRule = Omit<RuleRow, "chatId"> & { readonly chatId: ChatId };
/** A rule the guard has proven owner-GLOBAL — `chatId` is narrowed to `null` for the same reason. */
type GlobalRule = Omit<RuleRow, "chatId"> & { readonly chatId: null };

/** A rule PLUS the scope its authority was decided under. The discriminant is `chatId`, so a caller that
 *  branches on it gets the narrowed row for free and a caller that forgets to branch fails `tsc` the moment
 *  it reads a chat-only field. */
type ScopedRule = ChatScopedRule | GlobalRule;

/** Host-gate a chat directly (createRule on a chat/listRules/reorderRules). A non-member → leak-free
 *  AutomationChatNotFoundError; a member-not-host → `can()`'s DomainForbiddenError. */
export async function requireChatHost(ctx: GuardCtx, principal: Principal, chatId: ChatId): Promise<void> {
  const role = await loadCallerRole(ctx.db, chatId, principal.userId);
  if (role === undefined) {
    throw new AutomationChatNotFoundError(chatId);
  }
  ctx.can(principal, "host", { kind: "chat", membership: { role } });
}

/** Gate a rule by its OWN scope (updateRule/setRuleEnabled/deleteRule/listFires/testRule/runRuleNow) and hand
 *  back the loaded, scope-narrowed row so the caller skips a second read. Every refusal that could reveal
 *  another user's private lane is a `RuleNotFoundError`; see the header for why the two arms differ. */
export async function requireRuleAuthority(ctx: GuardCtx, principal: Principal, ruleId: AutomationRuleId): Promise<ScopedRule> {
  const rule = await selectRuleRow(ctx.db, ruleId);
  if (rule === undefined) {
    throw new RuleNotFoundError(ruleId);
  }
  const chatId = rule.chatId;
  if (chatId === null) {
    // The owner-global arm: the author IS the authority. `principal.userId` came from an authenticated
    // request, which re-checks `users.enabled` per request (D40 / Spine-Identity-and-Auth invariant 8), so "this caller is enabled"
    // is already proven upstream and is not re-derived here.
    if (rule.ownerId !== principal.userId) {
      throw new RuleNotFoundError(ruleId);
    }
    return { ...rule, chatId: null };
  }
  const role = await loadCallerRole(ctx.db, chatId, principal.userId);
  if (role === undefined) {
    throw new RuleNotFoundError(ruleId);
  }
  ctx.can(principal, "host", { kind: "chat", membership: { role } });
  return { ...rule, chatId };
}

/** C5 — the OWNER-GLOBAL twin of {@link holdsChatHostAuthority}: may this author's chat-less rules still act?
 *
 *  It exists for the same reason the chat predicate does — the dispatch must RE-PROVE a standing authority
 *  per fire, not trust the one that existed at mint. What it can prove is different, and that difference is
 *  the design rather than a weakening: a global rule has no room, so there is no roster, no resource and
 *  nothing for `can()` to decide over. What remains is the account itself, so this asks the one question that
 *  still has an answer — is the author still a live, ENABLED user? A disabled or deleted author's global
 *  rules stop firing, which is the exact analogue of an ex-host's chat rules stopping.
 *
 *  THE READ IS AN INJECTED OP, never a local `users` select: that table belongs to `domain/sessions` +
 *  `domain/admin` alone (the no-direct-users-read chokepoint), so the fact crosses as a wired predicate.
 *  Fail-CLOSED on every uncertainty, like its twin: no such user ⇒ `null`. The standing is the author as a funder, so a
 *  rule's model work spends only an account this read just proved. */
export function holdsOwnerAuthority(deps: Pick<AuthorityDeps, "isAuthorEnabled">, userId: UserId): Promise<AdmittedFunder | null> {
  return admitFunder(deps.isAuthorEnabled, userId);
}

/** Does `userId` hold HOST authority over `chatId` right now? An enabled account's present host seat, decided by `can()`.
 *  The standing is the author as a funder, `null` when it does not hold. */
export async function holdsChatHostAuthority(deps: AuthorityDeps, chatId: ChatId, userId: UserId): Promise<AdmittedFunder | null> {
  const [principal, role, author] = await Promise.all([
    deps.resolveAuthor(userId),
    loadCallerRole(deps.db, chatId, userId),
    admitFunder(deps.isAuthorEnabled, userId),
  ]);
  if (role === undefined || author === null) {
    return null;
  }
  // `null` is the denial verdict itself: `decideChat` in `guards/guard.ts` refuses with `DomainForbiddenError`,
  // and every caller reads it (`dispatch.ts` records `authority_refused`; `confirm-suggestion.ts` refuses
  // `author_lost_authority`). Any other throw rejects.
  try {
    deps.can(principal, "host", { kind: "chat", membership: { role } });
    return author;
  } catch (error) {
    if (!(error instanceof DomainForbiddenError)) {
      throw error;
    }
    return null;
  }
}

/** Does an open ask's ACTOR still hold the standing its ORIGIN requires? The answer differs by origin, and the
 *  difference is an owner ruling, not a convenience. Both origins die on a host handoff: no re-mint, no transfer.
 *
 *  - RULE: the author must still host. The ask was "may THIS author's rule act here".
 *  - PLUGIN: the installer need not host, because the authority is the yes of the host who saw the card. So the
 *    host recorded at raise must still host (re-proved through `can()`, like every host check here), and the
 *    installer must still be enabled and hold the SAME membership: a removal
 *    followed by a re-invite reuses the row, and only the recorded instance tells the two stays apart. The
 *    plugin's installed-and-enabled half is the confirm verb's injected `isPluginLive` read.
 *
 *  Never widen the plugin arm to "the confirmer hosts": the act runs as the installer, on their grants, so an
 *  installer who left must leave no executable card behind. */
export async function askActorStillStands(deps: AuthorityDeps, ask: PendingSuggestion): Promise<boolean> {
  // Only the plugin arm of the union carries a recorded standing; a nested `source.kind` check cannot narrow it.
  if (!("standing" in ask)) {
    return (await holdsChatHostAuthority(deps, ask.chatId, ask.actorUserId)) !== null;
  }
  const { hostUserId, installerMembership } = ask.standing;
  const [stillHosts, membership, installerEnabled] = await Promise.all([
    holdsChatHostAuthority(deps, ask.chatId, hostUserId),
    loadMembershipInstance(deps.db, ask.chatId, ask.actorUserId),
    deps.isAuthorEnabled(ask.actorUserId),
  ]);
  return (
    stillHosts !== null &&
    installerEnabled &&
    membership !== undefined &&
    membership.joinSeq === installerMembership.joinSeq &&
    membership.joinedAt === installerMembership.joinedAt
  );
}
