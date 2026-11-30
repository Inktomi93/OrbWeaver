// The hatch's own-drawing step (D362): the user's drawn sheet is one more pet beside the pack's creatures, held in the
// form until the hatch sends it.

import type { BuddyPose } from "@orb/contracts/buddy";
import type { SpritePack } from "@orb/kit/sprite-atlas";
import { Stack } from "@orb/ui/layout";
import { PixelScene, PixelSceneSlot } from "@orb/ui/pixel-scene";
import { RadioGroupPicker, RadioGroupPickerItem } from "@orb/ui/radio-group";
import { Sprite } from "@orb/ui/sprite";
import type { ReactElement } from "react";
import { QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useSuspenseQuery, useTRPC } from "#data";
import type { DrawnPet, OwnPetPick } from "../hooks/use-own-pet-pick.ts";
import { useOwnSheetPack } from "../hooks/use-own-sheet-pack.ts";
import { HATCH_PREVIEW_LABEL } from "../lib/buddy-copy.ts";
import { denPetLook } from "../lib/den-pet.ts";
import { DRAW_PET_LIST_LABEL, DRAW_PET_RESULT_LABEL, drawnPetLabel } from "../lib/fork-copy.ts";
import { DenDrawPet } from "./den-draw-pet.tsx";

/** The tab of the user's own drawing, beside the pack's category tabs. */
export const HATCH_OWN_TAB = "own-drawing";

interface PreviewCreature {
  readonly name: string;
  readonly sprite: SpritePack<BuddyPose>;
}

/** The pick's picture in the small habitat: the drawing when it is the pick, else the creature. */
export function HatchPreview({ own, creature }: { readonly own: OwnPetPick; readonly creature: PreviewCreature | undefined }): ReactElement | null {
  const pack = useOwnSheetPack(own.pick === null ? null : own.pick.sheetAssetId);
  if (own.pick !== null) {
    return (
      <PixelScene>
        <PixelSceneSlot anchor="ground-center">
          <Sprite pack={denPetLook(own.pick, pack).pack} pose="idle" label={`${HATCH_PREVIEW_LABEL}: ${DRAW_PET_RESULT_LABEL}`} size="lg" />
        </PixelSceneSlot>
      </PixelScene>
    );
  }
  return creature === undefined ? null : (
    <PixelScene>
      <PixelSceneSlot anchor="ground-center">
        <Sprite pack={creature.sprite} pose="idle" label={`${HATCH_PREVIEW_LABEL}: ${creature.name}`} size="pixel" zoom={2} />
      </PixelSceneSlot>
    </PixelScene>
  );
}

// Every sheet the user has drawn, newest first, as pets to pick again. The one the form already holds is listed even when
// the list does not carry it, so what is worn always shows.
function DrawnPets({ own, idPrefix }: { readonly own: OwnPetPick; readonly idPrefix: string }): ReactElement | null {
  const trpc = useTRPC();
  const { data: listed } = useSuspenseQuery(trpc.buddy.drawnPets.queryOptions());
  const held = own.drawn;
  const pets = held === null || listed.some((pet) => pet.sheetAssetId === held.sheetAssetId) ? listed : [held, ...listed];
  if (pets.length === 0) {
    return null;
  }
  return (
    <RadioGroupPicker
      density="tile"
      aria-label={DRAW_PET_LIST_LABEL}
      value={own.wears ? (held?.sheetAssetId ?? null) : null}
      onValueChange={(value): void => {
        const picked = pets.find((pet) => pet.sheetAssetId === value);
        if (picked !== undefined) {
          own.draw(picked);
          own.wear(true);
        }
      }}
    >
      {pets.map((pet, index) => (
        <DrawnPetItem key={pet.sheetAssetId} pet={pet} label={drawnPetLabel(pets.length - index)} idPrefix={idPrefix} />
      ))}
    </RadioGroupPicker>
  );
}

function DrawnPetItem({ pet, label, idPrefix }: { readonly pet: DrawnPet; readonly label: string; readonly idPrefix: string }): ReactElement {
  const pack = useOwnSheetPack(pet.sheetAssetId);
  return (
    <RadioGroupPickerItem
      value={pet.sheetAssetId}
      idPrefix={`${idPrefix}-pet-own-${pet.sheetAssetId}`}
      label={label}
      shape="square"
      art={<Sprite pack={denPetLook(pet, pack).pack} pose="idle" label={null} size="lg" />}
    />
  );
}

/** The own-drawing tab's body: draw, then pick any drawing like any pet. A hatched buddy already wears what is drawn, so
 *  the drawing is the pick at once. */
export function HatchOwnPanel({
  own,
  idPrefix,
  wornAtOnce,
}: {
  readonly own: OwnPetPick;
  readonly idPrefix: string;
  readonly wornAtOnce: boolean;
}): ReactElement {
  return (
    <Stack gap="block">
      <DenDrawPet
        wornAtOnce={wornAtOnce}
        onDrawn={(pet): void => {
          own.draw(pet);
          if (wornAtOnce) {
            own.wear(true);
          }
        }}
      />
      <QueryBoundary
        resetKeys={[]}
        fallback={<SkeletonRows count={2} shape="line" />}
        renderError={(_error, retry): ReactElement => <QueryErrorState label={DRAW_PET_LIST_LABEL} onRetry={retry} />}
      >
        <DrawnPets own={own} idPrefix={idPrefix} />
      </QueryBoundary>
    </Stack>
  );
}
