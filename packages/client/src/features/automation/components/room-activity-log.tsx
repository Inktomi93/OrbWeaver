// B11 — the room ACTIVITY log: a READ-ONLY, host-only readout of what
// THIS room did out-of-band while you were away. It reads `automation.listChatActivity` — the chat's fire
// log ACROSS all its rules, newest first — which is the SAME durable `automation_fires` store the per-rule
// `RuleFireLog` consumes (ONE-HOME; B11 invents no second store). Every automation dispatch is a row here:
// an auto-fire, a host Run-now, a NOTICE (the notify arm), a PLUGIN-tool run (the run_tool arm), and a
// human-CONFIRMED suggestion card (a `fired` row stamped with its confirmer in `detail.confirmedByUserId`).
//
// Each row names the rule that acted, read from the `listRules` the "This chat" tab holds under the same key, and
// the name opens that rule's editor above the list; a fire whose rule is gone says so.
//
// The row renders the SAME badge/trigger/detail as the per-rule log, from the SHARED `fireOutcomeView` (`#lib`,
// the client door the Den's own fire row also draws it from) + `fireDetailLine` (`lib/rule-copy.ts`) (§5.5 one-home).
// `caps` is `null`: the room log spans every rule, so
// it holds no single rule's rate caps — `fireDetailLine(null)` renders the generic budget line rather than a
// wrong number. THE SEAM FOR B6: when the reactions plane lands, its "reactions-while-away digest" pairs into
// this same readout (spec §7 B11 "Rides the B6 wave") — a second source merged BELOW, not a second surface.

import type { AutomationRuleId, ChatId } from "@orb/kit/ids";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { Row, Stack } from "@orb/ui/layout";
import { editActionName } from "@orb/ui/lib";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useRef, useState } from "react";
import { MutedLine } from "#components";
import { useSuspenseQuery, useTRPC } from "#data";
import { fireOutcomeView, testId, timeLib, triggerLabel } from "#lib";
import { activeDurableLocalUserId, ruleDraftOwnerCurrent } from "#state";
import { ACTIVITY_DELETED_RULE_TEXT } from "../lib/automation-names.ts";
import { fireDetailLine } from "../lib/rule-copy.ts";
import { RuleEditor } from "./rule-editor.tsx";

/** The recent tail the tab requests — a room spans several rules, so a slightly deeper page than the
 *  per-rule log's; the server caps at `AUTOMATION_FIRES_LIST_MAX_LIMIT` regardless. */
const ROOM_ACTIVITY_LIMIT = 30;

/** Was this fire a human-CONFIRMED suggestion? A confirmed card records who authorized it in
 *  `detail.confirmedByUserId` (confirm-suggestion.ts) — its PRESENCE is what distinguishes a confirmed card
 *  from an automatic fire, which is the datum B11 calls the "confirmer stamp". */
function wasConfirmed(detail: Record<string, unknown> | null): boolean {
  return typeof detail?.["confirmedByUserId"] === "string";
}

export interface RoomActivityLogProps {
  readonly chatId: ChatId;
}

/** The room Activity readout for one chat (host-only, newest first). Suspends on `listChatActivity`; the
 *  contributing tab wraps it in the CONTEXT panel's own `QueryBoundary`. */
export function RoomActivityLog({ chatId }: RoomActivityLogProps): ReactElement {
  const trpc = useTRPC();
  const { data: fires } = useSuspenseQuery(trpc.automation.listChatActivity.queryOptions({ chatId, limit: ROOM_ACTIVITY_LIMIT }));
  // The rules the "This chat" tab reads under this same key: one cached read names every row's rule.
  const { data: rules } = useSuspenseQuery(trpc.automation.listRules.queryOptions({ chatId }));
  const [openRuleId, setOpenRuleId] = useState<AutomationRuleId | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const owner = activeDurableLocalUserId();
  const ready = owner !== null && ruleDraftOwnerCurrent(owner);
  const openRule = rules.find((rule) => rule.id === openRuleId) ?? null;
  const close = (): void => {
    setOpenRuleId(null);
    opener.current?.focus();
  };

  if (fires.length === 0) {
    // The tab's opening statement, not a footnote under a datum: `quiet` is the voice for a muted body line
    // (an empty state), `gloss` is the micro step a sentence like this one is not set at.
    return <MutedLine>Nothing yet: when a rule fires, posts a notice, runs a tool, or you confirm a card, it shows up here.</MutedLine>;
  }

  return (
    <Stack gap="block" data-testid={testId("roomActivityLog")}>
      {openRule === null || owner === null ? null : (
        <RuleEditor
          key={`${owner}:${openRule.id}`}
          identity={openRule.id}
          owner={owner}
          chatId={chatId}
          creation={null}
          rule={openRule}
          ruleId={openRule.id}
          onClose={close}
        />
      )}
      {fires.map((fire) => {
        const view = fireOutcomeView(fire.outcome);
        // `caps: null` — the room log spans every rule, so no single rule's caps apply (see the header).
        const detail = fireDetailLine(fire.outcome, fire.detail, null);
        const rule = rules.find((candidate) => candidate.id === fire.ruleId);
        return (
          <Stack key={fire.id} gap="tight" data-slot="activity-row">
            <Row gap="block" align="center" justify="between">
              <Row minWidth="shrinks" gap="block" align="center" wrap={true}>
                <Badge tone={view.tone} size="sm">
                  {view.label}
                </Badge>
                {wasConfirmed(fire.detail) ? (
                  <Badge tone="info" size="sm">
                    Confirmed
                  </Badge>
                ) : null}
                {/* A fire outlives its rule only in the window between the two reads; the row says so rather than naming nothing. */}
                {rule === undefined ? (
                  <Text voice="gloss">{ACTIVITY_DELETED_RULE_TEXT}</Text>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!ready}
                    aria-label={editActionName(rule.name)}
                    onClick={(event): void => {
                      opener.current = event.currentTarget;
                      setOpenRuleId(rule.id);
                    }}
                  >
                    {rule.name}
                  </Button>
                )}
                <Text voice="gloss">{triggerLabel(fire.triggerType)}</Text>
              </Row>
              <Text className="shrink-0" voice="gloss">
                {timeLib.formatRelativeCompact(fire.firedAt)}
              </Text>
            </Row>
            {detail === null ? null : <Text voice="gloss">{detail}</Text>}
          </Stack>
        );
      })}
    </Stack>
  );
}
