// 4573 — the familiar's RULE FIRES tab: what a rule the familiar authored actually did, read from the host's
// durable fire ledger (`automation.listBuddyFires`), never inferred from a transcript. The read is owner-scoped
// and spans every room and the library, so it needs no chat on show; each row names the rule at the name it
// holds now, what that rule does in its own stored arms, the room it watches (4576), the terminal the fire
// reached and when.
//
// The row's words come from `#lib` (`fireOutcomeView`, `ruleActsLine`, `ruleGloss`, `deriveChatTitle`): the
// automation feature's logs and this tab draw the SAME vocabulary, and `client-features-no-cross` is why those
// copies live at the shared door rather than in either feature. A clean `fired` row's own `detail` is null, so
// "what it did" is the rule's arm list — the only honest source the fire row carries.

import type { BuddyFireRoom, BuddyFireView } from "@orb/contracts/automation";
import { Badge } from "@orb/ui/badge";
import { Card } from "@orb/ui/card";
import { EmptyState } from "@orb/ui/empty-state";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { MutedLine } from "#components";
import { useSuspenseQuery, useTRPC } from "#data";
import { deriveChatTitle, fireOutcomeView, ruleActsLine, ruleGloss, timeLib } from "#lib";
import {
  DEN_FIRE_GLOBAL_ROOM,
  DEN_FIRE_LEFT_ROOM,
  DEN_FIRES_EMPTY_DESCRIPTION,
  DEN_FIRES_EMPTY_TITLE,
  DEN_RULE_FIRES_HEADING,
  DEN_RULE_FIRES_LIST_NAME,
  denFireRoomLine,
} from "../lib/buddy-copy.ts";

/** The recent tail the tab requests; the server caps it at `AUTOMATION_FIRES_LIST_MAX_LIMIT` regardless. */
const DEN_FIRES_LIMIT = 30;

// The room a fire's rule watches, in the app's ONE title chain. A rule that watches every chat says it has no room;
// a room its owner can no longer open says that instead of reading as a global rule.
function fireRoomLine(room: BuddyFireRoom): string {
  switch (room.scope) {
    case "room":
      return denFireRoomLine(deriveChatTitle(room.room.title, room.room.participantNames));
    case "everyChat":
      return DEN_FIRE_GLOBAL_ROOM;
    case "left":
      return DEN_FIRE_LEFT_ROOM;
    default:
      return assertNeverRoom(room);
  }
}

function assertNeverRoom(room: never): string {
  throw new Error(`fireRoomLine: unhandled BuddyFireRoom ${JSON.stringify(room)}`);
}

// A corrupt arm blob is `[]` for the same reason a rule with no arms is, and `ruleActsLine` would print a bare
// "Runs X: ." for it. `ruleGloss` owns the honest unreadable line (#1558), so the row borrows it instead of
// re-spelling a second "can't be read" sentence.
function FireRow({ fire }: { readonly fire: BuddyFireView }): ReactElement {
  const view = fireOutcomeView(fire.outcome);
  const does = fire.actionsCorrupt
    ? ruleGloss({ description: null, trigger: { type: fire.triggerType }, actions: [], actionsCorrupt: true })
    : ruleActsLine({ trigger: { type: fire.triggerType }, actions: fire.actions });
  return (
    <Card frame="soft" role="listitem" data-fire-outcome={fire.outcome}>
      <Stack gap="tight">
        <Row align="center" gap="block" justify="between">
          <Row align="center" gap="block" minWidth="shrinks" wrap={true}>
            <Badge size="sm" tone={view.tone}>
              {view.label}
            </Badge>
            <Text>{fire.ruleName}</Text>
          </Row>
          <Text className="shrink-0" voice="gloss">
            {timeLib.formatRelativeCompact(fire.firedAt)}
          </Text>
        </Row>
        <MutedLine>{fireRoomLine(fire.room)}</MutedLine>
        <MutedLine>{does}</MutedLine>
      </Stack>
    </Card>
  );
}

/** Every recent fire of a rule the familiar authored, newest first, for its Rule fires tab. */
export function DenFires(): ReactElement {
  const trpc = useTRPC();
  const { data: fires } = useSuspenseQuery(trpc.automation.listBuddyFires.queryOptions({ limit: DEN_FIRES_LIMIT }));
  return (
    <Section level={2} kicker={DEN_RULE_FIRES_HEADING} data-slot="den-rule-fires">
      {fires.length === 0 ? (
        <EmptyState title={DEN_FIRES_EMPTY_TITLE} description={DEN_FIRES_EMPTY_DESCRIPTION} action={null} />
      ) : (
        <Stack role="list" aria-label={DEN_RULE_FIRES_LIST_NAME} gap="block">
          {fires.map((fire) => (
            <FireRow key={fire.id} fire={fire} />
          ))}
        </Stack>
      )}
    </Section>
  );
}
