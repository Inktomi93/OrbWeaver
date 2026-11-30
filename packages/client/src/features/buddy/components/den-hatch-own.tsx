// The hatch's own-drawing step (D362): the user's drawn sheet is one more pet beside the pack's creatures, held in the
// form until the hatch sends it.

import type { BuddyPose } from "@orb/contracts/buddy";
import type { SpritePack } from "@orb/kit/sprite-atlas";
import { Stack } from "@orb/ui/layout";
import { RadioGroupPicker, RadioGroupPickerItem } from "@orb/ui/radio-group";
import { Sprite } from "@orb/ui/sprite";
import type { ReactElement } from "react";
import type { OwnPetPick } from "../hooks/use-own-pet-pick.ts";
import { useOwnSheetPack } from "../hooks/use-own-sheet-pack.ts";
import { HATCH_PREVIEW_LABEL } from "../lib/buddy-copy.ts";
import type { DenCocoonStage } from "../lib/den-cocoon.ts";
import type { HatchRevealPhase } from "../lib/den-hatch-reveal.ts";
import { useHatchReveal } from "../lib/den-hatch-reveal.ts";
import { denPetLook } from "../lib/den-pet.ts";
import { DRAW_PET_RESULT_LABEL } from "../lib/fork-copy.ts";
import { DenCocoon } from "./den-cocoon.tsx";
import { DenDrawPet } from "./den-draw-pet.tsx";
import { DenRoom } from "./den-room.tsx";

// A familiar not yet hatched has no stats, so its preview stands in the room a tie of stats gives.
const HATCH_PREVIEW_ROOM = "hearth";
const REVEAL_STAGE = { sealed: "sealed", hatching: "hatching", hatched: "husk" } as const satisfies Record<HatchRevealPhase, DenCocoonStage>;

/** The tab of the user's own drawing, beside the pack's category tabs. */
export const HATCH_OWN_TAB = "own-drawing";
const OWN_PET_VALUE = "own";

interface PreviewCreature {
  readonly name: string;
  readonly sprite: SpritePack<BuddyPose>;
}

/** The pick's picture in the small habitat: the drawing when it is the pick, else the creature. */
export function HatchPreview({ own, creature }: { readonly own: OwnPetPick; readonly creature: PreviewCreature | undefined }): ReactElement | null {
  const pack = useOwnSheetPack(own.pick === null ? null : own.pick.sheetAssetId);
  const reveal = useHatchReveal();
  const cocoonPiece = <DenCocoon stage={REVEAL_STAGE[reveal.phase]} onPlayed={reveal.played} />;
  if (own.pick !== null) {
    return (
      <DenRoom
        room={HATCH_PREVIEW_ROOM}
        asleep={false}
        view="room"
        fixed={{
          cocoon: cocoonPiece,
          familiar: <Sprite pack={denPetLook(own.pick, pack).pack} pose="idle" label={`${HATCH_PREVIEW_LABEL}: ${DRAW_PET_RESULT_LABEL}`} size="lg" />,
        }}
      />
    );
  }
  return creature === undefined ? null : (
    <DenRoom
      room={HATCH_PREVIEW_ROOM}
      asleep={false}
      view="room"
      fixed={{
        cocoon: cocoonPiece,
        familiar: <Sprite pack={creature.sprite} pose="idle" label={`${HATCH_PREVIEW_LABEL}: ${creature.name}`} size="pixel" zoom={2} />,
      }}
    />
  );
}

/** The own-drawing tab's body: draw, then pick the result like any pet. A hatched buddy already wears what is drawn, so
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
  const pack = useOwnSheetPack(own.drawn === null ? null : own.drawn.sheetAssetId);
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
      {own.drawn === null ? null : (
        <RadioGroupPicker
          density="tile"
          aria-label={DRAW_PET_RESULT_LABEL}
          value={own.wears ? OWN_PET_VALUE : null}
          onValueChange={(value): void => own.wear(value === OWN_PET_VALUE)}
        >
          <RadioGroupPickerItem
            value={OWN_PET_VALUE}
            idPrefix={`${idPrefix}-pet-own`}
            label={DRAW_PET_RESULT_LABEL}
            shape="square"
            art={<Sprite pack={denPetLook(own.drawn, pack).pack} pose="idle" label={null} size="lg" />}
          />
        </RadioGroupPicker>
      )}
    </Stack>
  );
}
