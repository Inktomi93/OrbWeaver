// The hatch, the one thing the Den shows before the buddy exists: a name, a temperament and a pet, each optional, and a
// live preview of the pick in a small habitat. Its soul switch is on by default, so a hatch asks the picked model for the
// buddy's name and personality (one model call) unless the user turns it off, which keeps the canned soul and calls
// nothing. The pets are the Cozy Pixel Animals pack's (`BUDDY_PET_PACKS`), one tab
// per category in the pack's own order; a pick is one pet across every tab. What the buddy may do is chosen here too and
// goes with the hatch, so the buddy is born with it. Nothing is sent until Hatch.

import type { BuddyHatchForm, BuddyTemperament } from "@orb/contracts/buddy";
import { BUDDY_NAME_MAX, BUDDY_PET_DEFAULT, BUDDY_PET_PACKS, BUDDY_TEMPERAMENTS } from "@orb/contracts/buddy";
import type { UserConnectionId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { COZY_PIXEL_ART } from "@orb/ui/cozy-pixel";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import { Stack } from "@orb/ui/layout";
import { RadioGroupPicker, RadioGroupPickerItem } from "@orb/ui/radio-group";
import { Sprite } from "@orb/ui/sprite";
import { Heading, Text } from "@orb/ui/text";
import type { ReactElement, ReactNode } from "react";
import { useId, useState } from "react";
import { SettingSwitchRow } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { connectionBindingRefusalOf, rethrowUnlessTrpcFailure } from "#lib";
import { beginHatch, hatchRefused, useHatchRevealPhase } from "#state";
import { useHatchBuddy } from "../hooks/use-buddy-mutations.ts";
import { useOwnPetPick } from "../hooks/use-own-pet-pick.ts";
import {
  DEN_HATCH_ACTION,
  DEN_HATCH_DESCRIPTION,
  DEN_HATCH_NEEDS_MODEL,
  DEN_HATCH_TITLE,
  GRANTS_HEADING,
  GRANTS_NOTE,
  HATCH_MODEL_SUBJECT,
  HATCH_NAME_LABEL,
  HATCH_NAME_PLACEHOLDER,
  HATCH_PET_LABEL,
  HATCH_SOUL_DESCRIPTION,
  HATCH_SOUL_LABEL,
  HATCH_TEMPERAMENT_LABEL,
} from "../lib/buddy-copy.ts";
import { HATCH_GRANTS_DEFAULT, HATCH_TEMPERAMENT_EMOTE, HATCH_TEMPERAMENTS } from "../lib/den-model.ts";
import type { GrantSet } from "./den-grants.tsx";
import { GrantsChecklist } from "./den-grants.tsx";
import { HatchPreview } from "./den-hatch-own.tsx";
import { HatchRequirement } from "./den-hatch-requirement.tsx";
import { DenPetPicker } from "./den-pet-picker.tsx";

const PACK = BUDDY_PET_PACKS[BUDDY_PET_DEFAULT.pack];

function isTemperament(value: unknown): value is BuddyTemperament {
  return BUDDY_TEMPERAMENTS.some((temperament) => temperament === value);
}

/** What to do about a missing model: the line saying how, and the one button that does it. */
export interface HatchModelDoor {
  readonly next: string;
  readonly label: string;
  readonly onOpen: () => void;
}

/** `connectionId` is the model the buddy is born with; Hatch waits, and says why, until there is one. `model` is the step
 *  that picks it, drawn first: it is the one required step, and `modelDoor` is the way to it from the notice beside Hatch. */
export function DenHatch({
  connectionId,
  model,
  modelDoor,
}: {
  readonly connectionId: UserConnectionId | null;
  readonly model: ReactNode;
  readonly modelDoor: HatchModelDoor;
}): ReactElement {
  const trpc = useTRPC();
  const hatch = useHatchBuddy({ trpc, invalidation: useInvalidation() });
  const phase = useHatchRevealPhase();
  const [name, setName] = useState("");
  const [temperament, setTemperament] = useState<BuddyTemperament | null>(null);
  const [creature, setCreature] = useState<string>(BUDDY_PET_DEFAULT.creature);
  // The user's own drawing, once drawn, and whether it is the pick: a drawn sheet is one more pet beside the pack's.
  const own = useOwnPetPick();
  const [soul, setSoul] = useState(true);
  const [grants, setGrants] = useState<GrantSet>(new Set(HATCH_GRANTS_DEFAULT));
  const picked = PACK.creatures[creature];
  const ids = useId();
  const temperamentHeading = `${ids}-temperament`;
  const petHeading = `${ids}-pet`;
  const needsModel = `${ids}-needs-model`;
  // A refused pick (the connection is gone, cannot make tool calls, or refuses background work) is said beside Hatch.
  const refusal = hatch.error === null ? null : connectionBindingRefusalOf(hatch.error, HATCH_MODEL_SUBJECT);
  const form: Omit<BuddyHatchForm, "connectionId"> = {
    grants: [...grants],
    ...(name.trim() === "" ? {} : { name: name.trim() }),
    ...(temperament === null ? {} : { temperament }),
    pet: own.pick ?? { pack: BUDDY_PET_DEFAULT.pack, creature },
    ...(soul ? { soul: true } : {}),
  };
  return (
    <Stack gap="section" minWidth="shrinks" data-slot="den-hatch">
      <Stack gap="tight">
        <Heading level={2}>{DEN_HATCH_TITLE}</Heading>
        <Text voice="quiet">{DEN_HATCH_DESCRIPTION}</Text>
      </Stack>

      {/* The model is the one required step and the grants are what the familiar may do, so both come before the preview
          and the optional choices; the preview scrolls itself into view when the hatch starts. */}
      {model}
      <Stack gap="tight">
        <Heading level={3} voice="kicker">
          {GRANTS_HEADING}
        </Heading>
        <GrantsChecklist value={grants} onChange={setGrants} />
        <Text voice="quiet">{GRANTS_NOTE}</Text>
      </Stack>

      <HatchPreview own={own} creature={picked} />

      <Field label={HATCH_NAME_LABEL}>
        <Input value={name} maxLength={BUDDY_NAME_MAX} placeholder={HATCH_NAME_PLACEHOLDER} onValueChange={setName} />
      </Field>

      <Stack gap="tight">
        <Heading level={3} voice="kicker" id={temperamentHeading}>
          {HATCH_TEMPERAMENT_LABEL}
        </Heading>
        <RadioGroupPicker
          aria-labelledby={temperamentHeading}
          value={temperament}
          onValueChange={(value): void => {
            if (isTemperament(value)) {
              setTemperament(value);
            }
          }}
        >
          {BUDDY_TEMPERAMENTS.map((id) => (
            <RadioGroupPickerItem
              key={id}
              value={id}
              idPrefix={`${ids}-temperament-${id}`}
              label={HATCH_TEMPERAMENTS[id].label}
              description={HATCH_TEMPERAMENTS[id].description}
              shape="none"
              meta={<Sprite pack={COZY_PIXEL_ART[HATCH_TEMPERAMENT_EMOTE[id]]} pose="play" label={null} size="pixel" frame={0} />}
            />
          ))}
        </RadioGroupPicker>
      </Stack>

      <Stack gap="tight" minWidth="shrinks">
        <Heading level={3} voice="kicker" id={petHeading}>
          {HATCH_PET_LABEL}
        </Heading>
        <DenPetPicker creature={creature} onCreature={setCreature} own={own} labelledBy={petHeading} idPrefix={ids} />
      </Stack>

      <SettingSwitchRow label={HATCH_SOUL_LABEL} description={HATCH_SOUL_DESCRIPTION} checked={soul} onChange={setSoul} />
      {connectionId === null ? (
        <HatchRequirement reason={DEN_HATCH_NEEDS_MODEL} next={modelDoor.next} id={needsModel} action={{ label: modelDoor.label, onOpen: modelDoor.onOpen }} />
      ) : null}
      {refusal === null ? null : (
        <Text voice="gloss" role="alert" cap="prose" tone="warning">
          {refusal}
        </Text>
      )}
      <Button
        loading={hatch.isPending || phase === "hatching"}
        disabled={connectionId === null}
        {...(connectionId === null ? { "aria-describedby": needsModel } : {})}
        onClick={(): void => {
          if (connectionId === null) {
            return;
          }
          // The cocoon hatches while the hatch is sent; a refusal seals it again. A refused pick is said beside Hatch;
          // useHatchBuddy toasts any other refusal, such as the switch turned off.
          beginHatch();
          hatch.mutateAsync({ ...form, connectionId }).catch((error: unknown) => {
            hatchRefused();
            rethrowUnlessTrpcFailure(error);
          });
        }}
      >
        {DEN_HATCH_ACTION}
      </Button>
    </Stack>
  );
}
