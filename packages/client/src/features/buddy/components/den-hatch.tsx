// The hatch, the one thing the Den shows before the buddy exists: the cocoon in its habitat and a single Hatch control.
// The control opens the popup where the hatch is chosen, so the Den keeps the surprise: a hatch with no pick previews
// nothing of the familiar, and only the cocoon plays. The popup closes before the hatch is sent, so that play is seen
// rather than covered; a refusal seals the cocoon again and is said beside the control.

import { BUDDY_PET_DEFAULT, BUDDY_PET_PACKS } from "@orb/contracts/buddy";
import type { UserConnectionId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Stack } from "@orb/ui/layout";
import { Heading, Text } from "@orb/ui/text";
import type { ReactElement, ReactNode } from "react";
import { useRef, useState } from "react";
import { ConnectionWindowDoor } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { connectionBindingRefusalOf, refusesGuessedWindow, rethrowUnlessTrpcFailure } from "#lib";
import { beginHatch, hatchRefused, useHatchRevealPhase } from "#state";
import { useHatchBuddy } from "../hooks/use-buddy-mutations.ts";
import type { HatchForm } from "../hooks/use-hatch-form.ts";
import { useHatchForm } from "../hooks/use-hatch-form.ts";
import { DEN_HATCH_ACTION, DEN_HATCH_DESCRIPTION, DEN_HATCH_TITLE, HATCH_MODEL_SUBJECT, HATCH_SURPRISE_NOTE } from "../lib/buddy-copy.ts";
import { HatchPreview } from "./den-hatch-own.tsx";
import type { HatchModelDoor } from "./den-hatch-popup.tsx";
import { DenHatchPopup } from "./den-hatch-popup.tsx";

const PACK = BUDDY_PET_PACKS[BUDDY_PET_DEFAULT.pack];

/** `connectionId` is the model the buddy is born with; the popup's Hatch waits, and says why, until there is one. `model`
 *  is the step that picks it, drawn first in the popup, `modelDoor` is the way to it from the notice beside Hatch, and
 *  `pickedModel` names the pick a refusal is about, because the popup is gone when the line prints. */
export function DenHatch({
  connectionId,
  model,
  modelDoor,
  pickedModel,
}: {
  readonly connectionId: UserConnectionId | null;
  readonly model: ReactNode;
  readonly modelDoor: HatchModelDoor;
  readonly pickedModel?: string | undefined;
}): ReactElement {
  const trpc = useTRPC();
  const hatch = useHatchBuddy({ trpc, invalidation: useInvalidation() });
  const phase = useHatchRevealPhase();
  const form = useHatchForm();
  const [open, setOpen] = useState(false);
  // The hatch button is where focus came from: the popup has no trigger of its own, so it hands focus back here on close.
  const hatchButton = useRef<HTMLButtonElement>(null);
  // The connection and the form the popup asked to hatch with, frozen at the footer's Hatch and held until the close
  // motion ends: the cocoon plays in view, and what it sends is exactly what the popup showed. A close that asked for no
  // hatch leaves this null.
  const pending = useRef<{ readonly connectionId: UserConnectionId; readonly form: HatchForm["value"] } | null>(null);
  const picked = form.creature === null ? undefined : PACK.creatures[form.creature];
  // A refused pick (the connection is gone, cannot make tool calls, refuses background work, or states no window) is said
  // beside Hatch.
  const refusal = hatch.error === null ? null : connectionBindingRefusalOf(hatch.error, HATCH_MODEL_SUBJECT, pickedModel);
  // A guessed window's fix is the picked connection's window row; the popup's pick is still that connection.
  const windowOf = connectionId !== null && refusesGuessedWindow(hatch.error) ? connectionId : null;
  const request = (connection: UserConnectionId): void => {
    // The payload is the one on screen now, captured before the popup starts leaving.
    pending.current = { connectionId: connection, form: form.value };
    setOpen(false);
  };
  const closed = (next: boolean): void => {
    const pick = pending.current;
    if (next || pick === null) {
      return;
    }
    pending.current = null;
    // The cocoon hatches while the hatch is sent; a refusal seals it again. useHatchBuddy toasts any other refusal, such
    // as the switch turned off.
    beginHatch();
    hatch.mutateAsync({ ...pick.form, connectionId: pick.connectionId }).catch((error: unknown) => {
      hatchRefused();
      rethrowUnlessTrpcFailure(error);
    });
  };
  return (
    <Stack gap="section" minWidth="shrinks" data-slot="den-hatch">
      <Stack gap="tight">
        <Heading level={2}>{DEN_HATCH_TITLE}</Heading>
        <Text voice="quiet">{DEN_HATCH_DESCRIPTION}</Text>
      </Stack>

      {/* The cocoon leads, so the hatch plays in view, and nothing else of the familiar exists until it opens. */}
      <HatchPreview drawn={form.drawn} creature={picked} />

      {refusal === null ? null : (
        <Text voice="gloss" role="alert" cap="prose" tone="warning">
          {refusal}
          {windowOf === null ? null : (
            <>
              {" "}
              <ConnectionWindowDoor connectionId={windowOf} />
            </>
          )}
        </Text>
      )}
      <Stack gap="tight">
        <Button ref={hatchButton} loading={phase === "hatching"} onClick={(): void => setOpen(true)}>
          {DEN_HATCH_ACTION}
        </Button>
        <Text voice="gloss" cap="prose">
          {HATCH_SURPRISE_NOTE}
        </Text>
      </Stack>

      <DenHatchPopup
        open={open}
        onOpenChange={setOpen}
        onOpenChangeComplete={closed}
        onHatch={request}
        finalFocus={hatchButton}
        form={form}
        connectionId={connectionId}
        model={model}
        modelDoor={modelDoor}
      />
    </Stack>
  );
}
