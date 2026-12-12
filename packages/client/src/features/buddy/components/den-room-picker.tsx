// The Den's room choice (`buddy.denRoom`): follow the familiar's strongest stat, or keep one room. It saves on pick
// through the user-settings door, and the Den reads the stored choice back, so it holds across reloads and devices.

import { buddyDenRoomOf } from "@orb/contracts/buddy";
import type { BuddyDenRoom, UserSettings } from "@orb/contracts/settings";
import { BUDDY_DEN_ROOM_AUTO, BUDDY_DEN_ROOMS } from "@orb/contracts/settings";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { Section } from "@orb/ui/layout";
import type { SelectOption } from "@orb/ui/select";
import { Select } from "@orb/ui/select";
import type { ReactElement } from "react";
import { useState } from "react";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { configSettingLabel, configSubcategory } from "#state";
import { useUpdateBuddySettings } from "../hooks/use-buddy-mutations.ts";
import { DEN_ROOM_LABEL, denRoomAutoLabel } from "../lib/buddy-copy.ts";

const DEN = configSubcategory(CONFIG_CATALOG.buddy, "den");
const ROOM_KEY = "denRoom";

type RoomChoice = UserSettings["buddy"]["denRoom"];

export function DenRoomPicker(): ReactElement {
  const trpc = useTRPC();
  const update = useUpdateBuddySettings({ trpc, invalidation: useInvalidation() });
  const { data: settings } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  const { data: companion } = useSuspenseQuery(trpc.buddy.companion.queryOptions());
  // The pick shows at once; the stored value takes over when the settings bus brings it back, or returns on a failed save.
  const [pending, setPending] = useState<RoomChoice | null>(null);
  const stored = settings.config.buddy.denRoom;
  if (pending !== null && pending === stored) {
    setPending(null);
  }
  const followed: BuddyDenRoom = buddyDenRoomOf(companion.stats);
  const items: readonly SelectOption<RoomChoice>[] = [
    { value: BUDDY_DEN_ROOM_AUTO, label: denRoomAutoLabel(followed) },
    ...BUDDY_DEN_ROOMS.map((room) => ({ value: room, label: DEN_ROOM_LABEL[room] })),
  ];
  return (
    <Section level={2} kicker={DEN.label} data-slot="den-room-picker">
      <Select
        label={configSettingLabel(DEN, ROOM_KEY)}
        items={items}
        value={pending ?? stored}
        disabled={update.isPending}
        onValueChange={(value): void => {
          // The select reports null when it is cleared; the choice always holds one room or auto.
          if (value === null) {
            return;
          }
          setPending(value);
          // useUpdateBuddySettings carries its errorToast.
          update.mutateAsync({ section: "buddy", patch: { denRoom: value } }).catch((error: unknown) => {
            setPending(null);
            rethrowUnlessTrpcFailure(error);
          });
        }}
      />
    </Section>
  );
}
