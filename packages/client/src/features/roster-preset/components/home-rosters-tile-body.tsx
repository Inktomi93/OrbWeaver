// The Home "Rosters" tile body: each saved roster, one press from a running chat (D263). It reads the
// picker's `rosterPreset.list` key, and an empty library never reaches it: the tile's `useVisible` hides it.

import { blobUrl } from "@orb/contracts/assets";
import type { RosterPresetSummary } from "@orb/contracts/roster-preset";
import { HOME_ROSTER_PREVIEW_LIMIT } from "@orb/contracts/roster-preset";
import { AvatarStack, avatarStackInlineSize } from "@orb/ui/avatar-stack";
import { Button } from "@orb/ui/button";
import { Icon, MessagesSquare, Swords } from "@orb/ui/icons";
import { Row, Stack } from "@orb/ui/layout";
import { ListRow } from "@orb/ui/list-row";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { CollectionGrid } from "#components";
import { useSuspenseQueries, useTRPC } from "#data";
import { timeLib } from "#lib";
import { useStartRoster } from "../hooks/use-start-roster.ts";
import { rosterCountsSuffix } from "../lib/roster-copy.ts";
import { rosterScent } from "../lib/roster-model.ts";
import { ROSTER_SAVED_NAME, rosterStartChatName } from "../lib/roster-names.ts";
import { rosterStampLine } from "../lib/roster-stamp.ts";

// Faces a row spends before the "+N" chip: the chat rows' budget, so a roster and its room match.
const STACK_SLOTS = 4;

function RosterStartRow(props: {
  readonly roster: RosterPresetSummary;
  /** The stack slots every row's leading column reserves. */
  readonly leadingSlots: number;
  readonly busy: boolean;
  readonly onStart: (roster: RosterPresetSummary) => void;
}): ReactElement {
  const { roster, leadingSlots, busy, onStart } = props;
  return (
    <ListRow
      actions={
        // The name carries what the press applies (rules, group behavior): consent belongs on the control.
        <Button
          aria-label={rosterStartChatName(roster.name, rosterCountsSuffix(roster))}
          disabled={busy}
          variant="ghost"
          onClick={(): void => onStart(roster)}
          size="sm"
        >
          {/* A campaign's Start wears the chat list's game glyph: the control that births the game says so,
              and the name keeps its width at the phone column. */}
          <Icon icon={roster.game === null ? MessagesSquare : Swords} size="sm" />
          Start
        </Button>
      }
      leading={
        <Row align="center" className="shrink-0" style={{ minInlineSize: avatarStackInlineSize(leadingSlots, "md") }}>
          <AvatarStack
            aria-label={roster.members.map((member) => member.name).join(", ")}
            items={roster.members.map((member) => ({ name: member.name, ...(member.avatarHash === null ? {} : { src: blobUrl(member.avatarHash) }) }))}
            max={STACK_SLOTS}
            size="md"
          />
        </Row>
      }
      // Two-up rows wrap their pitch to two lines; the faces and Start stay on the name's line instead of centring on it.
      align="start"
      // A roster saved from a room has no description; its census and names stand in.
      subtitle={roster.description === "" ? rosterScent(roster, rosterStampLine(roster, timeLib)) : roster.description}
      subtitleStep="label"
      subtitleWrap={true}
      title={roster.name}
    />
  );
}

export function HomeRostersTileBody(): ReactElement {
  const trpc = useTRPC();
  const [{ data: rosters }, { data: count }] = useSuspenseQueries({
    queries: [trpc.rosterPreset.list.queryOptions({ limit: HOME_ROSTER_PREVIEW_LIMIT }), trpc.rosterPreset.count.queryOptions()],
  });
  const start = useStartRoster();
  // Every leading slot takes the widest stack's size, so the names share one left edge down the tile.
  const leadingSlots = Math.min(Math.max(1, ...rosters.map((roster) => roster.members.length)), STACK_SLOTS);
  return (
    // The tile frame's heading names the region, so the list stays unnamed.
    // Rows go two-up at Home's two-column step, so the shelf pays half the rows of height beside the hearth.
    <Stack>
      {count > rosters.length ? (
        <Text voice="gloss">
          {rosters.length} of {count} rosters
        </Text>
      ) : null}
      <CollectionGrid
        cols="pairWide"
        gap="tight"
        itemKey={(roster): string => roster.id}
        items={rosters}
        label={ROSTER_SAVED_NAME}
        renderItem={(roster): ReactElement => <RosterStartRow busy={start.isPending} leadingSlots={leadingSlots} onStart={start.startRoster} roster={roster} />}
      />
    </Stack>
  );
}
