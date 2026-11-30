// Change the hatched familiar's look: the hatch's own picker (the pack's creatures and the user's drawing) in a dialog,
// starting on what the familiar wears now. A drawing is worn the moment it is made, so Save matters for a creature pick.

import type { BuddyPet } from "@orb/contracts/buddy";
import { BUDDY_OWN_PET_PACK, BUDDY_PET_DEFAULT, BUDDY_PET_PACKS } from "@orb/contracts/buddy";
import { Button } from "@orb/ui/button";
import { Stack } from "@orb/ui/layout";
import { Heading } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useId, useState } from "react";
import { FormDialogPopup, FormDialogRoot } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useSetBuddyPet } from "../hooks/use-fork-mutations.ts";
import { useOwnPetPick } from "../hooks/use-own-pet-pick.ts";
import { CHANGE_PET_ACTION, CHANGE_PET_DESCRIPTION, CHANGE_PET_PICKER_LABEL, CHANGE_PET_SUBMIT } from "../lib/fork-copy.ts";
import { DenPetPicker } from "./den-pet-picker.tsx";

const PACK = BUDDY_PET_PACKS[BUDDY_PET_DEFAULT.pack];

/** Whether two pets are the same pick, so Save has something to save only for a different one. */
function samePet(a: BuddyPet, b: BuddyPet): boolean {
  if (a.pack === BUDDY_OWN_PET_PACK) {
    return b.pack === BUDDY_OWN_PET_PACK && a.sheetAssetId === b.sheetAssetId;
  }
  return b.pack !== BUDDY_OWN_PET_PACK && a.pack === b.pack && a.creature === b.creature && a.variant === b.variant;
}

/** The creature the picker starts on: the one worn, else the hatch's default. */
function startingCreature(pet: BuddyPet): string {
  return pet.pack === BUDDY_PET_DEFAULT.pack && Object.hasOwn(PACK.creatures, pet.creature) ? pet.creature : BUDDY_PET_DEFAULT.creature;
}

function ChangePetPopup({ pet, onClose }: { readonly pet: BuddyPet; readonly onClose: () => void }): ReactElement {
  const trpc = useTRPC();
  const setPet = useSetBuddyPet({ trpc, invalidation: useInvalidation() });
  const [creature, setCreature] = useState(startingCreature(pet));
  const own = useOwnPetPick(pet.pack === "own" ? pet : null);
  const heading = useId();
  const idPrefix = useId();
  const next: BuddyPet = own.pick ?? { pack: BUDDY_PET_DEFAULT.pack, creature };
  return (
    <FormDialogPopup
      title={CHANGE_PET_ACTION}
      description={CHANGE_PET_DESCRIPTION}
      submit={{
        label: CHANGE_PET_SUBMIT,
        loading: setPet.isPending,
        disabled: samePet(next, pet),
        onSubmit: (): void => {
          // useSetBuddyPet carries its errorToast.
          setPet.mutateAsync({ pet: next }).then(onClose).catch(rethrowUnlessTrpcFailure);
        },
      }}
    >
      <Stack gap="tight" minWidth="shrinks">
        <Heading level={3} voice="kicker" id={heading}>
          {CHANGE_PET_PICKER_LABEL}
        </Heading>
        <DenPetPicker creature={creature} onCreature={setCreature} own={own} labelledBy={heading} idPrefix={idPrefix} wornAtOnce={true} />
      </Stack>
    </FormDialogPopup>
  );
}

/** The Den's Change your familiar: the button and its dialog. `pet` is what the familiar wears now. */
export function DenChangePet({ pet }: { readonly pet: BuddyPet }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <FormDialogRoot
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button type="button" variant="outline" size="sm">
          {CHANGE_PET_ACTION}
        </Button>
      }
    >
      <ChangePetPopup
        pet={pet}
        onClose={(): void => {
          setOpen(false);
        }}
      />
    </FormDialogRoot>
  );
}
