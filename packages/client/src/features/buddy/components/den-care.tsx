// The familiar's care in the Den: a treat of one food from a menu, play with its toy, and a lasting mute. Each is
// flavour only: a host event that moves its mood, a stat and its bond, never a capability and never a penalty. After a
// treat or play the pet acts it out (`useDenCare`); the favourite food, which the Den never names, plays the happy pose
// after the eating one. The row holds only the two care acts and one overflow menu: the mute and Change your familiar are
// choices about the familiar, not care. The mute is a checked menu item, so it reads on or off; it writes the same
// `buddy.reactions` setting as the Reactions switch, so muted the familiar says no reaction lines.

import type { BuddyPet } from "@orb/contracts/buddy";
import { BUDDY_FOODS, buddyFavouriteFood } from "@orb/contracts/buddy";
import { Button } from "@orb/ui/button";
import { Ellipsis, Icon } from "@orb/ui/icons";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@orb/ui/menu";
import type { ReactElement } from "react";
import { useState } from "react";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { startDenCare } from "#state";
import { useFeedBuddy, useMuteBuddy, usePlayBuddy } from "../hooks/use-buddy-mutations.ts";
import { DEN_FEED_ACTION, DEN_FOOD_LABEL, DEN_MORE_ACTIONS, DEN_MUTE_ACTION, DEN_PLAY_ACTION } from "../lib/buddy-copy.ts";
import { CHANGE_PET_ACTION } from "../lib/fork-copy.ts";
import { DenChangePet } from "./den-change-pet.tsx";

export function DenCareActions({ pet }: { readonly pet: BuddyPet }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const feed = useFeedBuddy({ trpc, invalidation });
  const play = usePlayBuddy({ trpc, invalidation });
  const update = useMuteBuddy({ trpc, invalidation });
  const { data: settings } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  // The press shows at once; the stored value takes over when the settings bus brings it back, or returns on a failed save.
  const [pending, setPending] = useState<boolean | null>(null);
  const [changing, setChanging] = useState(false);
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
                  .then(() => startDenCare(food === favourite ? "fed-favourite" : "fed", food))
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
            .then(() => startDenCare("played", null))
            .catch(rethrowUnlessTrpcFailure);
        }}
      >
        {DEN_PLAY_ACTION}
      </Button>
      <Menu>
        <MenuTrigger
          render={
            <Button aria-label={DEN_MORE_ACTIONS} variant="ghost" square={true} size="sm" type="button">
              <Icon icon={Ellipsis} size="sm" />
            </Button>
          }
        />
        <MenuPopup align="start">
          <MenuCheckboxItem
            checked={!(pending ?? speaks)}
            disabled={update.isPending}
            closeOnClick={false}
            onCheckedChange={(muted): void => {
              setPending(!muted);
              // useMuteBuddy carries its errorToast.
              update.mutateAsync({ section: "buddy", patch: { reactions: !muted } }).catch((error: unknown) => {
                setPending(null);
                rethrowUnlessTrpcFailure(error);
              });
            }}
          >
            {DEN_MUTE_ACTION}
          </MenuCheckboxItem>
          <MenuSeparator />
          <MenuItem onClick={(): void => setChanging(true)}>{CHANGE_PET_ACTION}</MenuItem>
        </MenuPopup>
      </Menu>
      <DenChangePet pet={pet} open={changing} onOpenChange={setChanging} />
    </>
  );
}
