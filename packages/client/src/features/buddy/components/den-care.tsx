// The familiar's care in the Den: a treat of one food from a menu, play with its toy, and a lasting mute. Each is
// flavour only: a host event that moves its mood, a stat and its bond, never a capability and never a penalty. After a
// treat or play the pet acts it out (`useDenCare`); the favourite food, which the Den never names, plays the happy pose
// after the eating one. The mute writes the same `buddy.reactions` setting as the Reactions switch, so muted the
// familiar says no reaction lines.

import type { BuddyPet } from "@orb/contracts/buddy";
import { BUDDY_FOODS, buddyFavouriteFood } from "@orb/contracts/buddy";
import { Button } from "@orb/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@orb/ui/menu";
import { Toggle } from "@orb/ui/toggle";
import type { ReactElement } from "react";
import { useState } from "react";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useFeedBuddy, usePlayBuddy, useUpdateBuddySettings } from "../hooks/use-buddy-mutations.ts";
import type { DenCare } from "../hooks/use-den-care.ts";
import { DEN_FEED_ACTION, DEN_FOOD_LABEL, DEN_MUTE_ACTION, DEN_PLAY_ACTION } from "../lib/buddy-copy.ts";

interface DenCareActionsProps {
  readonly pet: BuddyPet;
  readonly care: DenCare;
}

export function DenCareActions({ pet, care }: DenCareActionsProps): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const feed = useFeedBuddy({ trpc, invalidation });
  const play = usePlayBuddy({ trpc, invalidation });
  const update = useUpdateBuddySettings({ trpc, invalidation });
  const { data: settings } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  // The press shows at once; the stored value takes over when the settings bus brings it back, or returns on a failed save.
  const [pending, setPending] = useState<boolean | null>(null);
  const speaks = settings.config.buddy.reactions;
  if (pending !== null && pending === speaks) {
    setPending(null);
  }
  const favourite = buddyFavouriteFood(pet);
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button variant="outline" size="sm" loading={feed.isPending}>
              {DEN_FEED_ACTION}
            </Button>
          }
        />
        <MenuPopup align="start">
          {BUDDY_FOODS.map((food) => (
            <MenuItem
              key={food}
              onClick={(): void => {
                // useFeedBuddy carries its errorToast.
                feed
                  .mutateAsync({ food })
                  .then(() => care.start(food === favourite ? "fed-favourite" : "fed", food))
                  .catch(rethrowUnlessTrpcFailure);
              }}
            >
              {DEN_FOOD_LABEL[food]}
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
      <Button
        variant="outline"
        size="sm"
        loading={play.isPending}
        onClick={(): void => {
          // usePlayBuddy carries its errorToast.
          play
            .mutateAsync()
            .then(() => care.start("played", null))
            .catch(rethrowUnlessTrpcFailure);
        }}
      >
        {DEN_PLAY_ACTION}
      </Button>
      <Toggle
        variant="outline"
        size="sm"
        pressed={!(pending ?? speaks)}
        disabled={update.isPending}
        onPressedChange={(muted): void => {
          setPending(!muted);
          // useUpdateBuddySettings carries its errorToast.
          update.mutateAsync({ section: "buddy", patch: { reactions: !muted } }).catch((error: unknown) => {
            setPending(null);
            rethrowUnlessTrpcFailure(error);
          });
        }}
      >
        {DEN_MUTE_ACTION}
      </Toggle>
    </>
  );
}
