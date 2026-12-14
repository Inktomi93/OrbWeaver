import type { RuleOrigin, RulePresetId, RulePresetKnobValues, RulePresetView, RuleView } from "@orb/contracts/automation";
import type { Principal } from "@orb/contracts/identity";
import type { AutomationRuleId, ChatId } from "@orb/kit/ids";
import type { IanaTimeZone } from "@orb/kit/time";

export interface CreateRuleFromPresetParams {
  readonly principal: Principal;
  /** The room to mint into, or NULL for the owner-GLOBAL lane. It must AGREE with the named preset's own
   *  declared `scope` and the verb refuses a mismatch typed — a preset's rules are written against a scope
   *  (a global preset's arms may not touch a room), so pairing them wrongly is an authoring error the mint
   *  names rather than a configuration the engine tries to honour. */
  readonly chatId: ChatId | null;
  readonly presetId: RulePresetId;
  /** A PARTIAL bag: an absent key takes its descriptor default, an unknown key is refused. */
  readonly knobs?: RulePresetKnobValues;
  /** The minting caller's zone, stamped on every rule of the set (an hours knob means the caller's hours). */
  readonly timeZone: IanaTimeZone;
  /** VERB-ONLY (never on the tRPC wire — the mint's input schema does not spell it, so a client can never claim a
   *  preset's rules as another's): the buddy approval path stamps `buddy`, which is what the one kill switch turns
   *  off; every other caller leaves it out and the set is its user's own. */
  readonly origin?: RuleOrigin;
}

export interface SetRuleEnabledParams {
  readonly principal: Principal;
  readonly ruleId: AutomationRuleId;
  readonly enabled: boolean;
}

export interface DeleteRuleParams {
  readonly principal: Principal;
  readonly ruleId: AutomationRuleId;
}

export interface ListRulesParams {
  readonly principal: Principal;
  readonly chatId: ChatId;
}

/** Mint a preset's ordered rule set into a chat, or into the owner-global lane. */
export type CreateRuleFromPresetOp = (params: CreateRuleFromPresetParams) => Promise<RuleView[]>;
/** Enable or disable a rule (host-only). */
export type SetRuleEnabledOp = (params: SetRuleEnabledParams) => Promise<void>;
/** Delete a rule (host-only). */
export type DeleteRuleOp = (params: DeleteRuleParams) => Promise<void>;
/** List a chat's rules (host-only), ordered by position. */
export type ListRulesOp = (params: ListRulesParams) => Promise<RuleView[]>;
/** The preset picker's read model: the committed catalogue projected to the wire view, in catalogue order. */
export type ListRulePresetsOp = () => RulePresetView[];
