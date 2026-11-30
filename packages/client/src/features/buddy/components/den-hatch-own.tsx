// The hatch's own-drawing step (D362): the user's drawn sheet is one more pet beside the pack's creatures, held in the
// form until the hatch sends it. The tab holds the hatch run, which draws a sheet step by step, and the one-shot draw.

import type { BuddyPose } from "@orb/contracts/buddy";
import type { SpritePack } from "@orb/kit/sprite-atlas";
import { Stack } from "@orb/ui/layout";
import { scrollBehavior } from "@orb/ui/lib";
import { RadioGroupPicker, RadioGroupPickerItem } from "@orb/ui/radio-group";
import { Sprite } from "@orb/ui/sprite";
import type { ReactElement } from "react";
import { useEffect, useRef } from "react";
import { QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useSuspenseQuery, useTRPC } from "#data";
import type { HatchRevealPhase } from "#state";
import { hatchPlayed, useHatchRevealPhase } from "#state";
import type { DrawnPet, OwnPetPick } from "../hooks/use-own-pet-pick.ts";
import { useOwnSheetPack } from "../hooks/use-own-sheet-pack.ts";
import { HATCH_PREVIEW_LABEL } from "../lib/buddy-copy.ts";
import type { DenCocoonStage } from "../lib/den-cocoon.ts";
import { denPetLook } from "../lib/den-pet.ts";
import { DEN_HATCH_ROOM } from "../lib/den-rooms.ts";
import { DRAW_PET_LIST_LABEL, DRAW_PET_RESULT_LABEL, drawnPetLabel } from "../lib/fork-copy.ts";
import { DenCocoon } from "./den-cocoon.tsx";
import { DenDrawPet } from "./den-draw-pet.tsx";
import { DenHatchRun } from "./den-hatch-run.tsx";
import { DenRoom } from "./den-room.tsx";

const REVEAL_STAGE = { sealed: "sealed", hatching: "hatching", hatched: "husk" } as const satisfies Record<HatchRevealPhase, DenCocoonStage>;

/** The tab of the user's own drawing, beside the pack's category tabs. */
export const HATCH_OWN_TAB = "own-drawing";

interface PreviewCreature {
  readonly name: string;
  readonly sprite: SpritePack<BuddyPose>;
}

/** The pick's picture in the small habitat: the drawing when it is the pick, else the creature. When the hatch starts,
 *  the habitat comes into view, since Hatch sits at the foot of a form taller than the screen. */
export function HatchPreview({ own, creature }: { readonly own: OwnPetPick; readonly creature: PreviewCreature | undefined }): ReactElement | null {
  const pack = useOwnSheetPack(own.pick === null ? null : own.pick.sheetAssetId);
  const phase = useHatchRevealPhase();
  const habitat = useRef<HTMLDivElement>(null);
  const hatching = phase === "hatching";
  useEffect(() => {
    if (hatching) {
      habitat.current?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
    }
  }, [hatching]);
  const cocoonPiece = <DenCocoon stage={REVEAL_STAGE[phase]} onPlayed={hatchPlayed} />;
  let familiar: ReactElement;
  if (own.pick !== null) {
    familiar = <Sprite pack={denPetLook(own.pick, pack).pack} pose="idle" label={`${HATCH_PREVIEW_LABEL}: ${DRAW_PET_RESULT_LABEL}`} size="lg" />;
  } else if (creature !== undefined) {
    familiar = <Sprite pack={creature.sprite} pose="idle" label={`${HATCH_PREVIEW_LABEL}: ${creature.name}`} size="pixel" zoom={2} />;
  } else {
    return null;
  }
  return (
    <Stack ref={habitat} data-slot="hatch-habitat">
      <DenRoom room={DEN_HATCH_ROOM} asleep={false} view="room" fixed={{ cocoon: cocoonPiece, familiar }} />
    </Stack>
  );
}

// Every sheet the user has drawn, newest first, as pets to pick again, each numbered in the order it was drawn so a number
// never moves when older drawings fall off the list. The one the form already holds is listed even when the list does not
// carry it, so what is worn always shows.
function DrawnPets({ own, idPrefix }: { readonly own: OwnPetPick; readonly idPrefix: string }): ReactElement | null {
  const trpc = useTRPC();
  const { data: listed } = useSuspenseQuery(trpc.buddy.drawnPets.queryOptions());
  const held = own.drawn;
  const entries = listed.map((pet) => ({ pet, label: drawnPetLabel(pet.number) }));
  const pets =
    held === null || listed.some((pet) => pet.sheetAssetId === held.sheetAssetId) ? entries : [{ pet: held, label: DRAW_PET_RESULT_LABEL }, ...entries];
  if (pets.length === 0) {
    return null;
  }
  return (
    <RadioGroupPicker
      density="tile"
      aria-label={DRAW_PET_LIST_LABEL}
      value={own.wears ? (held?.sheetAssetId ?? null) : null}
      onValueChange={(value): void => {
        const picked = pets.find(({ pet }) => pet.sheetAssetId === value);
        if (picked !== undefined) {
          own.draw({ pack: picked.pet.pack, sheetAssetId: picked.pet.sheetAssetId });
          own.wear(true);
        }
      }}
    >
      {pets.map(({ pet, label }) => (
        <DrawnPetItem key={pet.sheetAssetId} pet={pet} label={label} idPrefix={idPrefix} />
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
      art={<Sprite pack={denPetLook(pet, pack).pack} pose="idle" label={null} size="fill" />}
    />
  );
}

/** The own-drawing tab's body: draw, through the hatch run or in one shot, then pick any drawing like any pet. A hatched buddy already wears what is drawn, so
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
      <DenHatchRun />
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
