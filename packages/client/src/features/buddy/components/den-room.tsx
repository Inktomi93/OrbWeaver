// The Den's room: one room record (`lib/den-rooms.ts`) drawn as a layered pixel scene around the familiar. Every prop is
// decoration and hidden from assistive tech; the familiar is the one named picture, and it comes in from the caller.

import type { BuddyDenRoom } from "@orb/contracts/settings";
import { COZY_PIXEL_ART } from "@orb/ui/cozy-pixel";
import type { PixelSceneBox } from "@orb/ui/pixel-scene";
import { PIXEL_SCENE_DEPTHS, PixelScene, PixelSceneSlot } from "@orb/ui/pixel-scene";
import { Sprite } from "@orb/ui/sprite";
import type { ReactElement, ReactNode } from "react";
import type { DenFixedSlot, DenFixedSlotPlace, DenRoomSlot } from "../lib/den-rooms.ts";
import { DEN_FIXED_SLOT_NAMES, DEN_FIXED_SLOTS, DEN_PERCH_VIEW, DEN_STAGE, denRoomSlots } from "../lib/den-rooms.ts";

export interface DenRoomProps {
  readonly room: BuddyDenRoom;
  readonly asleep: boolean;
  /** The whole room, or the narrow perch: the cocoon's corner and the familiar's column. */
  readonly view: "room" | "perch";
  /** What stands in each fixed slot; the familiar's is required, the rest wait empty until their art lands. */
  readonly fixed: Readonly<Partial<Record<DenFixedSlot, ReactNode>>> & { readonly familiar: ReactNode };
  /** How far left of its own place the familiar stands, in art pixels, while it wanders; it glides there. */
  readonly familiarLeft?: number;
}

// A room's slots never share a box, so the box names the slot.
const boxKey = ({ x, y, w, h }: PixelSceneBox): string => `${String(x)},${String(y)},${String(w)},${String(h)}`;

function RoomSlot({ slot }: { readonly slot: DenRoomSlot }): ReactElement {
  if (slot.kind === "surface") {
    return <PixelSceneSlot box={slot.box} paint={slot.paint} />;
  }
  return (
    <PixelSceneSlot box={slot.box} align={slot.align ?? "center"} name="prop">
      {slot.art.map((art, at) => (
        <Sprite key={`${art}-${String(at)}`} pack={COZY_PIXEL_ART[art]} pose="play" label={null} size="pixel" />
      ))}
    </PixelSceneSlot>
  );
}

export function DenRoom({ room, asleep, view, fixed, familiarLeft = 0 }: DenRoomProps): ReactElement {
  const now = asleep ? "asleep" : "awake";
  const filled = DEN_FIXED_SLOT_NAMES.filter((name) => name !== "familiar" && fixed[name] !== undefined).map((name) => DEN_FIXED_SLOTS[name].box);
  const slots = denRoomSlots(room, filled).filter((slot) => slot.kind === "surface" || slot.shows === undefined || slot.shows === now);
  return (
    <PixelScene
      width={DEN_STAGE.w}
      height={DEN_STAGE.h}
      {...(view === "perch" ? { view: DEN_PERCH_VIEW } : {})}
      layers={Object.fromEntries(
        PIXEL_SCENE_DEPTHS.map((depth) => [
          depth,
          <>
            {slots
              .filter((slot) => slot.depth === depth)
              .map((slot) => (
                <RoomSlot key={boxKey(slot.box)} slot={slot} />
              ))}
            {DEN_FIXED_SLOT_NAMES.filter((name) => DEN_FIXED_SLOTS[name].depth === depth).map((name) => {
              const place: DenFixedSlotPlace = DEN_FIXED_SLOTS[name];
              return (
                <PixelSceneSlot
                  key={name}
                  box={name === "familiar" ? { ...place.box, x: place.box.x - familiarLeft } : place.box}
                  name={name}
                  rest={place.rest}
                  align={place.align}
                  shiftX={place.shiftX}
                  glide={name === "familiar"}
                >
                  {fixed[name]}
                </PixelSceneSlot>
              );
            })}
          </>,
        ]),
      )}
    />
  );
}
