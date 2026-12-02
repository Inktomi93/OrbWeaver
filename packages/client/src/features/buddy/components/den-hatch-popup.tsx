// The hatch popup: the one place the hatch is chosen, opened by the Den's Hatch so the Den itself stays the cocoon and its
// offer. The model the buddy is born with is its one required step; the look is a surprise, or the user's own drawing,
// which draws on their Image generation model and says why it cannot when that role is unset or blocked. Everything else —
// the grants, the name, the temperament, the pack pet and the soul switch — folds under More choices. The footer's Hatch
// closes the popup first: the Den hears `onOpenChangeComplete` and only then sends the hatch, so the cocoon plays in view.

import type { BuddyTemperament } from "@orb/contracts/buddy";
import { BUDDY_NAME_MAX, BUDDY_TEMPERAMENTS } from "@orb/contracts/buddy";
import type { UserConnectionId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { COZY_PIXEL_ART } from "@orb/ui/cozy-pixel";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import { Stack } from "@orb/ui/layout";
import { RadioGroupPicker, RadioGroupPickerItem } from "@orb/ui/radio-group";
import { Sprite } from "@orb/ui/sprite";
import { Heading, Text } from "@orb/ui/text";
import type { ReactElement, ReactNode, RefObject } from "react";
import { useId } from "react";
import { FlowDialog, SettingSwitchRow } from "#components";
import { DIALOG_VERBS } from "#lib";
import type { HatchForm, HatchLook } from "../hooks/use-hatch-form.ts";
import { HATCH_LOOKS } from "../hooks/use-hatch-form.ts";
import { useImageWait } from "../hooks/use-image-wait.ts";
import {
  DEN_HATCH_NEEDS_MODEL,
  GRANTS_HEADING,
  GRANTS_NOTE,
  HATCH_CONFIRM_ACTION,
  HATCH_LOOK_DRAWN,
  HATCH_LOOK_DRAWN_DESCRIPTION,
  HATCH_LOOK_LABEL,
  HATCH_LOOK_NEEDS_SHEET,
  HATCH_LOOK_SURPRISE,
  HATCH_LOOK_SURPRISE_DESCRIPTION,
  HATCH_MORE_CHOICES_ACTION,
  HATCH_NAME_LABEL,
  HATCH_NAME_PLACEHOLDER,
  HATCH_PET_LABEL,
  HATCH_POPUP_TITLE,
  HATCH_SOUL_DESCRIPTION,
  HATCH_SOUL_LABEL,
  HATCH_TEMPERAMENT_LABEL,
} from "../lib/buddy-copy.ts";
import { HATCH_TEMPERAMENT_EMOTE, HATCH_TEMPERAMENTS } from "../lib/den-model.ts";
import { GrantsChecklist } from "./den-grants.tsx";
import { HatchOwnPanel } from "./den-hatch-own.tsx";
import { HatchRequirement } from "./den-hatch-requirement.tsx";
import { DenPetPicker } from "./den-pet-picker.tsx";

const LOOKS = {
  surprise: { label: HATCH_LOOK_SURPRISE, description: HATCH_LOOK_SURPRISE_DESCRIPTION },
  drawn: { label: HATCH_LOOK_DRAWN, description: HATCH_LOOK_DRAWN_DESCRIPTION },
} as const satisfies Record<HatchLook, { readonly label: string; readonly description: string }>;

function isLook(value: unknown): value is HatchLook {
  return HATCH_LOOKS.some((look) => look === value);
}

function isTemperament(value: unknown): value is BuddyTemperament {
  return BUDDY_TEMPERAMENTS.some((temperament) => temperament === value);
}

/** What to do about a missing model: the line saying how, and the one button that does it. */
export interface HatchModelDoor {
  readonly next: string;
  readonly label: string;
  readonly onOpen: () => void;
}

export interface DenHatchPopupProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Base UI's close motion end: the hatch the footer asked for runs once the popup is out of the way. */
  readonly onOpenChangeComplete: (open: boolean) => void;
  readonly onHatch: (connectionId: UserConnectionId) => void;
  /** Where focus lands when the popup closes: the Den's Hatch, since no Base UI trigger exists to return it to. */
  readonly finalFocus: RefObject<HTMLElement | null>;
  readonly form: HatchForm;
  readonly connectionId: UserConnectionId | null;
  readonly model: ReactNode;
  readonly modelDoor: HatchModelDoor;
}

export function DenHatchPopup({
  open,
  onOpenChange,
  onOpenChangeComplete,
  onHatch,
  finalFocus,
  form,
  connectionId,
  model,
  modelDoor,
}: DenHatchPopupProps): ReactElement {
  const ids = useId();
  const lookHeading = `${ids}-look`;
  const temperamentHeading = `${ids}-temperament`;
  const petHeading = `${ids}-pet`;
  const needsModel = `${ids}-needs-model`;
  const needsSheet = `${ids}-needs-sheet`;
  const imageWait = useImageWait();
  // A sheet is the pet only under Draw my own, so the wait matters only there too.
  const drawing = form.look === "drawn";
  // What holds the hatch, by the id of the line that says why: the model it is born with, then the drawing's model, then
  // the drawing itself.
  let held: string | null = null;
  if (connectionId === null) {
    held = needsModel;
  } else if (drawing && imageWait !== null) {
    held = imageWait.id;
  } else if (drawing && form.drawn === null) {
    held = needsSheet;
  }
  return (
    <FlowDialog
      title={HATCH_POPUP_TITLE}
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
      dismiss={{ at: "footer", label: DIALOG_VERBS.cancel }}
      popupProps={{ finalFocus }}
      footer={
        <Button
          type="button"
          disabled={held !== null}
          {...(held === null ? {} : { "aria-describedby": held })}
          onClick={(): void => {
            if (connectionId !== null) {
              onHatch(connectionId);
            }
          }}
        >
          {HATCH_CONFIRM_ACTION}
        </Button>
      }
    >
      {model}

      {connectionId === null ? (
        <HatchRequirement reason={DEN_HATCH_NEEDS_MODEL} next={modelDoor.next} id={needsModel} action={{ label: modelDoor.label, onOpen: modelDoor.onOpen }} />
      ) : null}

      <Stack gap="tight">
        <Heading level={3} voice="kicker" id={lookHeading}>
          {HATCH_LOOK_LABEL}
        </Heading>
        <RadioGroupPicker
          aria-labelledby={lookHeading}
          value={form.look}
          onValueChange={(value): void => {
            if (isLook(value)) {
              form.setLook(value);
            }
          }}
        >
          {HATCH_LOOKS.map((look) => (
            <RadioGroupPickerItem
              key={look}
              value={look}
              idPrefix={`${ids}-look-${look}`}
              label={LOOKS[look].label}
              description={LOOKS[look].description}
              shape="none"
            />
          ))}
        </RadioGroupPicker>
      </Stack>

      {drawing ? (
        <Stack gap="tight" minWidth="shrinks">
          {held === needsSheet ? (
            <Text voice="gloss" id={needsSheet}>
              {HATCH_LOOK_NEEDS_SHEET}
            </Text>
          ) : null}
          <HatchOwnPanel own={form.own} idPrefix={ids} wait={imageWait} />
        </Stack>
      ) : null}

      {/* Everything a user may want to choose, folded away: the hatch is a surprise unless they ask for control. */}
      <Collapsible>
        <CollapsibleTrigger>{HATCH_MORE_CHOICES_ACTION}</CollapsibleTrigger>
        <CollapsiblePanel holds="controls">
          <Stack gap="section">
            <Stack gap="tight">
              <Heading level={3} voice="kicker">
                {GRANTS_HEADING}
              </Heading>
              <GrantsChecklist value={form.grants} onChange={form.setGrants} />
              <Text voice="quiet">{GRANTS_NOTE}</Text>
            </Stack>

            <Field label={HATCH_NAME_LABEL}>
              <Input value={form.name} maxLength={BUDDY_NAME_MAX} placeholder={HATCH_NAME_PLACEHOLDER} onValueChange={form.setName} />
            </Field>

            <Stack gap="tight">
              <Heading level={3} voice="kicker" id={temperamentHeading}>
                {HATCH_TEMPERAMENT_LABEL}
              </Heading>
              <RadioGroupPicker
                aria-labelledby={temperamentHeading}
                value={form.temperament}
                onValueChange={(value): void => {
                  if (isTemperament(value)) {
                    form.setTemperament(value);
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
              <DenPetPicker creature={form.creature} onCreature={form.setCreature} own={form.own} labelledBy={petHeading} idPrefix={ids} drawings={false} />
            </Stack>

            <SettingSwitchRow label={HATCH_SOUL_LABEL} description={HATCH_SOUL_DESCRIPTION} checked={form.soul} onChange={form.setSoul} />
          </Stack>
        </CollapsiblePanel>
      </Collapsible>
    </FlowDialog>
  );
}
