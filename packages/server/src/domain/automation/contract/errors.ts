// domain/automation/contract/errors — the automation slice's typed errors. A cap/shape/validation violation
// is an INVALID operation (`DomainOperationError` → BAD_REQUEST); a missing rule collapses to a leak-free
// not-found (`DomainNotFoundError` → NOT_FOUND). The DB CHECK is the ultimate guard for stored shapes; the
// pre-validation here gives a clean, typed refusal before the write. The rule-lifecycle errors are added below.

import type { AutomationReorderRefusalCode, AutomationRuleRefusalCode, AutomationSuggestionRefusalCode } from "@orb/contracts/automation";
import { ruleRefusalReason } from "@orb/contracts/automation";
import { DomainNotFoundError, DomainOperationError } from "@orb/kit/errors";
import type { AutomationRuleId, AutomationSuggestionId, ChatId } from "@orb/kit/ids";

/** The other coded automation refusals: a global variable past its cap, a birth request reused in another scope, a
 *  fire-rate budget out of range, and a plugin's quick-reply chips past the caps a rule's chips carry. */
export const AUTOMATION_REFUSAL_CODE = {
  budgetInvalid: "automation_budget_invalid",
  globalVariableInvalid: "global_variable_invalid",
  quickReplyOverCap: "automation_quick_reply_over_cap",
  ruleCreationScopeConflict: "automation_rule_creation_scope_conflict",
} as const;

/** A global-variable key/value violates its cap (key ≤ 128 chars, value ≤ 64 KiB, key non-empty). */
export class GlobalVariableInvalidError extends DomainOperationError {
  constructor(reason: string) {
    super(AUTOMATION_REFUSAL_CODE.globalVariableInvalid, reason);
  }
}

/** `createRule`/`updateRule` refused for a validation reason: a reserved action arm, an unparseable CEL predicate, an out-of-range arm cap, a cooldown floor violation, an
 *  unattached world-info book, or (`unknown_tool`) a `run_tool` arm naming a tool the rule's AUTHOR cannot
 *  drive under the existing rule-mint invariant. Carries a machine
 *  `code` for the editor's inline surface. */
export class RuleValidationError extends DomainOperationError {
  constructor(code: AutomationRuleRefusalCode, reason: string) {
    super(ruleRefusalReason(code), reason);
    this.name = this.constructor.name;
  }
}

/** A caller reused their own birth request in another immutable scope; reveals no foreign occupancy. */
export class RuleCreationScopeConflictError extends DomainOperationError {
  constructor() {
    super(AUTOMATION_REFUSAL_CODE.ruleCreationScopeConflict, "This creation request was already used for another scope.");
    this.name = this.constructor.name;
  }
}

/** A non-total order or a scope set changed before the SQL write; foreign and nonexistent IDs have one refusal. */
export class RuleReorderError extends DomainOperationError {
  constructor(code: AutomationReorderRefusalCode, reason: string) {
    super(code, reason);
    this.name = this.constructor.name;
  }
}

/** `setOwnerBudgets` refused: the fire-rate ceiling is not an integer in
 *  `0..AUTOMATION_BUDGET_MAX_FIRES_PER_HOUR`. The AUTHORITATIVE bound lives at the verb — the wire
 *  schema mirrors it — because the belt is loop safety and a caller reaching the domain from compose without
 *  the transport must meet the same ceiling an owner does. */
export class BudgetValidationError extends DomainOperationError {
  constructor(reason: string) {
    super(AUTOMATION_REFUSAL_CODE.budgetInvalid, reason);
    this.name = this.constructor.name;
  }
}

/** A rule id names no row the caller may act on — collapses "no such rule" and "not a present member of
 *  its chat" into ONE leak-free answer (the chat-membership precedent). */
export class RuleNotFoundError extends DomainNotFoundError {
  constructor(ruleId: AutomationRuleId) {
    super({ kind: "automation_rule", id: ruleId });
    this.name = this.constructor.name;
  }
}

/** S4 — a suggestion id names no pending ask the caller may act on. ONE leak-free answer collapsing every
 *  way an ask can be gone: never existed · already taken (the double-click / replace race — take-once) ·
 *  TTL-swept · voided by a host handoff or a rule disable · raised in a chat this caller is not a present
 *  member of. A host learning WHICH of those it was buys nothing and a non-member must learn nothing. */
export class SuggestionNotFoundError extends DomainNotFoundError {
  constructor(suggestionId: AutomationSuggestionId) {
    super({ kind: "automation_suggestion", id: suggestionId });
    this.name = this.constructor.name;
  }
}

/** S4 — the ask was CLAIMED (it is spent either way) and then refused by a re-check: the rule was disabled
 *  or deleted since it was raised, or its AUTHOR no longer holds host. A typed, user-visible refusal — the
 *  host asked for something that can no longer legitimately happen, and they are told which. */
export class SuggestionRefusedError extends DomainOperationError {
  constructor(code: AutomationSuggestionRefusalCode, reason: string) {
    super(code, reason);
    this.name = this.constructor.name;
  }
}

/** A chat-scoped rule verb (createRule/listRules/reorderRules) named a chat the caller is not a
 *  present member of — a leak-free not-found (a non-member never learns a foreign chat exists; the
 *  member-but-not-host case is a KNOWN existence and propagates `can()`'s DomainForbiddenError instead). */
export class AutomationChatNotFoundError extends DomainNotFoundError {
  constructor(chatId: ChatId) {
    super({ kind: "chat", id: chatId });
    this.name = this.constructor.name;
  }
}
