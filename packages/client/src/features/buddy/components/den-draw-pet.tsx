// Draw your own pet: a description goes to the user's own Image generation model and comes back as a sheet the buddy plays
// through the same pet path as a bundled creature (D362). The Den reads whether that role runs before it offers the draw,
// and a user with no running role sees why and gets the door to bind one beside the disabled Draw. A hatched buddy wears
// the drawing at once; before the hatch the hatch form holds it for the user to pick.

import type { BuddyPet } from "@orb/contracts/buddy";
import { BUDDY_PET_DESCRIPTION_MAX } from "@orb/contracts/buddy";
import { Button } from "@orb/ui/button";
import { Field } from "@orb/ui/field";
import { Stack } from "@orb/ui/layout";
import { Heading, Text } from "@orb/ui/text";
import { Textarea } from "@orb/ui/textarea";
import type { ReactElement } from "react";
import { useId, useState } from "react";
import { useImageModel } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { MODEL_ROLES_DOOR, rethrowUnlessTrpcFailure } from "#lib";
import { openConfigTo } from "#state";
import { useDrawBuddyPet } from "../hooks/use-fork-mutations.ts";
import {
  DRAW_PET_ACTION,
  DRAW_PET_BLOCKED,
  DRAW_PET_DESCRIPTION,
  DRAW_PET_FIELD,
  DRAW_PET_HEADING,
  DRAW_PET_NO_ROLE,
  DRAW_PET_OPEN_ROLES,
  DRAW_PET_WORN,
} from "../lib/fork-copy.ts";

type DrawnPet = Extract<BuddyPet, { readonly pack: "own" }>;

export interface DenDrawPetProps {
  /** The drawing, as the form holding it needs it. A hatched buddy already wears it. */
  readonly onDrawn?: (pet: DrawnPet) => void;
  /** Whether a drawing lands on the buddy itself, so the form says so beside Draw. */
  readonly wornAtOnce: boolean;
}

// Why Draw waits: no Image generation model is set, or the one that is cannot run. `null` while the role is read or runs.
function waitReason(state: ReturnType<typeof useImageModel>): string | null {
  switch (state.kind) {
    case "unset":
      return DRAW_PET_NO_ROLE;
    case "blocked":
      return DRAW_PET_BLOCKED;
    case "unknown":
    case "ready":
      return null;
  }
}

export function DenDrawPet({ onDrawn, wornAtOnce }: DenDrawPetProps): ReactElement {
  const trpc = useTRPC();
  const draw = useDrawBuddyPet({ trpc, invalidation: useInvalidation() });
  const image = useImageModel();
  const [description, setDescription] = useState("");
  const [drawn, setDrawn] = useState(false);
  const reason = waitReason(image);
  const reasonId = useId();
  const request = description.trim();
  return (
    <Stack gap="field" data-slot="den-draw-pet">
      <Stack gap="tight">
        <Heading level={3} voice="kicker">
          {DRAW_PET_HEADING}
        </Heading>
        <Text voice="quiet">{DRAW_PET_DESCRIPTION}</Text>
      </Stack>
      {/* Why the draw waits comes before the field, so a description is not typed for a draw that cannot run. */}
      {reason === null ? null : (
        <Stack gap="tight" align="start">
          <Text voice="gloss" tone="warning" id={reasonId}>
            {reason}
          </Text>
          <Button type="button" variant="outline" size="sm" onClick={(): void => openConfigTo(MODEL_ROLES_DOOR.group, MODEL_ROLES_DOOR.sub)}>
            {DRAW_PET_OPEN_ROLES}
          </Button>
        </Stack>
      )}
      <Field label={DRAW_PET_FIELD}>
        <Textarea rows={3} maxLength={BUDDY_PET_DESCRIPTION_MAX} value={description} onValueChange={setDescription} />
      </Field>
      <Button
        type="button"
        variant="outline"
        loading={draw.isPending}
        disabled={reason !== null || request === ""}
        {...(reason === null ? {} : { "aria-describedby": reasonId })}
        onClick={(): void => {
          // useDrawBuddyPet carries its errorToast.
          draw
            .mutateAsync({ description: request })
            .then((pet) => {
              setDrawn(true);
              if (pet.pack === "own") {
                onDrawn?.(pet);
              }
            })
            .catch(rethrowUnlessTrpcFailure);
        }}
      >
        {DRAW_PET_ACTION}
      </Button>
      {wornAtOnce && drawn ? (
        <Text voice="gloss" role="status">
          {DRAW_PET_WORN}
        </Text>
      ) : null}
    </Stack>
  );
}
