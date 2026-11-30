// The hatch, the one thing the Den shows before the buddy exists: a name, a temperament and a pet, each optional, and a
// live preview of the pick in a small habitat. Its soul switch is on by default, so a hatch asks the picked model for the
// buddy's name and personality (one model call) unless the user turns it off, which keeps the canned soul and calls
// nothing. The pets are the Cozy Pixel Animals pack's (`BUDDY_PET_PACKS`), one tab
// per category in the pack's own order; a pick is one pet across every tab. Nothing is sent until Hatch.

import type { BuddyHatchForm, BuddyTemperament } from "@orb/contracts/buddy";
import { BUDDY_NAME_MAX, BUDDY_PET_DEFAULT, BUDDY_PET_PACKS, BUDDY_TEMPERAMENTS } from "@orb/contracts/buddy";
import type { UserConnectionId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { COZY_PIXEL_ART } from "@orb/ui/cozy-pixel";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import { Row, Stack } from "@orb/ui/layout";
import { PixelScene, PixelSceneSlot } from "@orb/ui/pixel-scene";
import { RadioGroupPicker, RadioGroupPickerItem } from "@orb/ui/radio-group";
import { Sprite } from "@orb/ui/sprite";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@orb/ui/tabs";
import { Heading, Text } from "@orb/ui/text";
import type { ReactElement, ReactNode } from "react";
import { useId, useState } from "react";
import { SettingSwitchRow } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { connectionBindingRefusalOf, rethrowUnlessTrpcFailure } from "#lib";
import { useHatchBuddy, useSetBuddyGrants } from "../hooks/use-buddy-mutations.ts";
import {
  DEN_HATCH_ACTION,
  DEN_HATCH_DESCRIPTION,
  DEN_HATCH_NEEDS_MODEL,
  DEN_HATCH_TITLE,
  GRANTS_HEADING,
  GRANTS_NOTE,
  HATCH_GRANTS_FAILED,
  HATCH_GRANTS_HATCHED_TITLE,
  HATCH_GRANTS_LINE_NAME,
  HATCH_GRANTS_RETRY,
  HATCH_GRANTS_SKIP,
  HATCH_MODEL_SUBJECT,
  HATCH_NAME_LABEL,
  HATCH_NAME_PLACEHOLDER,
  HATCH_PET_LABEL,
  HATCH_PET_TABS_NAME,
  HATCH_PREVIEW_LABEL,
  HATCH_SOUL_DESCRIPTION,
  HATCH_SOUL_LABEL,
  HATCH_TEMPERAMENT_LABEL,
} from "../lib/buddy-copy.ts";
import { useHatchHold } from "../lib/den-hatch-hold.ts";
import { HATCH_GRANTS_DEFAULT, HATCH_TEMPERAMENT_EMOTE, HATCH_TEMPERAMENTS } from "../lib/den-model.ts";
import type { GrantSet } from "./den-grants.tsx";
import { GrantsChecklist } from "./den-grants.tsx";

const PACK = BUDDY_PET_PACKS[BUDDY_PET_DEFAULT.pack];
const CREATURES = Object.entries(PACK.creatures);

function isTemperament(value: unknown): value is BuddyTemperament {
  return BUDDY_TEMPERAMENTS.some((temperament) => temperament === value);
}

function isCreature(value: unknown): value is string {
  return typeof value === "string" && Object.hasOwn(PACK.creatures, value);
}

/** `connectionId` is the model the buddy is born with; Hatch waits, and says why, until there is one. `model` is the step
 *  that picks it, drawn above Hatch. */
export function DenHatch({ connectionId, model }: { readonly connectionId: UserConnectionId | null; readonly model: ReactNode }): ReactElement {
  const trpc = useTRPC();
  const hatch = useHatchBuddy({ trpc, invalidation: useInvalidation() });
  const [name, setName] = useState("");
  const [temperament, setTemperament] = useState<BuddyTemperament | null>(null);
  const [creature, setCreature] = useState<string>(BUDDY_PET_DEFAULT.creature);
  const [soul, setSoul] = useState(true);
  // What the buddy may do is chosen here and saved right after the hatch (`buddy.hatch` takes no grants). The hold keeps
  // this form on screen until the save lands, so a failed save can be said here with the choice still in hand.
  const [grants, setGrants] = useState<GrantSet>(new Set(HATCH_GRANTS_DEFAULT));
  const [grantsUnsaved, setGrantsUnsaved] = useState(false);
  const hold = useHatchHold();
  const grantsWrite = useSetBuddyGrants({ trpc, invalidation: useInvalidation(), failureShownInline: HATCH_GRANTS_LINE_NAME });
  const picked = PACK.creatures[creature];
  const [category, setCategory] = useState(picked?.category ?? PACK.categories[0]);
  const ids = useId();
  const temperamentHeading = `${ids}-temperament`;
  const petHeading = `${ids}-pet`;
  const needsModel = `${ids}-needs-model`;
  // A refused pick (the connection is gone, cannot make tool calls, or refuses background work) is said beside Hatch.
  const refusal = hatch.error === null ? null : connectionBindingRefusalOf(hatch.error, HATCH_MODEL_SUBJECT);
  const form: Omit<BuddyHatchForm, "connectionId"> = {
    ...(name.trim() === "" ? {} : { name: name.trim() }),
    ...(temperament === null ? {} : { temperament }),
    pet: { pack: BUDDY_PET_DEFAULT.pack, creature },
    ...(soul ? { soul: true } : {}),
  };
  const writeGrants = async (): Promise<void> => {
    try {
      await grantsWrite.mutateAsync({ actions: [...grants] });
    } catch (error) {
      setGrantsUnsaved(true);
      throw error;
    }
    hold.give();
  };
  const hatchBuddy = async (id: UserConnectionId): Promise<void> => {
    hold.take();
    try {
      await hatch.mutateAsync({ ...form, connectionId: id });
    } catch (error) {
      hold.give();
      throw error;
    }
    await writeGrants();
  };
  if (grantsUnsaved) {
    // The buddy exists, so the form's choices are done; only the grants wait, with the user's ticks still in hand.
    return (
      <Card frame="panel" data-slot="den-hatch">
        <Stack gap="section" minWidth="shrinks">
          <Heading level={2} face="display">
            {HATCH_GRANTS_HATCHED_TITLE}
          </Heading>
          <Text voice="gloss" role="alert" cap="prose" tone="warning">
            {HATCH_GRANTS_FAILED}
          </Text>
          <GrantsChecklist value={grants} onChange={setGrants} disabled={grantsWrite.isPending} />
          <Row gap="field" wrap={true}>
            <Button
              loading={grantsWrite.isPending}
              onClick={(): void => {
                // useSetBuddyGrants states its failure in this form's line above.
                writeGrants().catch(rethrowUnlessTrpcFailure);
              }}
            >
              {HATCH_GRANTS_RETRY}
            </Button>
            <Button variant="outline" disabled={grantsWrite.isPending} onClick={hold.give}>
              {HATCH_GRANTS_SKIP}
            </Button>
          </Row>
        </Stack>
      </Card>
    );
  }
  return (
    <Card frame="panel" data-slot="den-hatch">
      <Stack gap="section" minWidth="shrinks">
        <Stack gap="tight">
          <Heading level={2} face="display">
            {DEN_HATCH_TITLE}
          </Heading>
          <Text voice="quiet">{DEN_HATCH_DESCRIPTION}</Text>
        </Stack>

        {picked === undefined ? null : (
          <PixelScene>
            <PixelSceneSlot anchor="ground-center">
              <Sprite pack={picked.sprite} pose="idle" label={`${HATCH_PREVIEW_LABEL}: ${picked.name}`} size="pixel" zoom={2} />
            </PixelSceneSlot>
          </PixelScene>
        )}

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
          <Tabs value={category} onValueChange={(value): void => setCategory(typeof value === "string" ? value : category)}>
            <TabsList aria-label={HATCH_PET_TABS_NAME} track="strip">
              {PACK.categories.map((id) => (
                <TabsTab key={id} value={id} skin="pixel">
                  {id}
                </TabsTab>
              ))}
            </TabsList>
            {PACK.categories.map((id) => (
              <TabsPanel key={id} value={id}>
                <RadioGroupPicker
                  density="tile"
                  aria-labelledby={petHeading}
                  value={creature}
                  onValueChange={(value): void => {
                    if (isCreature(value)) {
                      setCreature(value);
                    }
                  }}
                >
                  {CREATURES.filter(([, entry]) => entry.category === id).map(([creatureId, entry]) => (
                    <RadioGroupPickerItem
                      key={creatureId}
                      value={creatureId}
                      idPrefix={`${ids}-pet-${creatureId}`}
                      label={entry.name}
                      shape="square"
                      art={<Sprite pack={entry.sprite} pose="idle" label={null} size="pixel" frame={0} />}
                    />
                  ))}
                </RadioGroupPicker>
              </TabsPanel>
            ))}
          </Tabs>
        </Stack>

        {model}
        <SettingSwitchRow label={HATCH_SOUL_LABEL} description={HATCH_SOUL_DESCRIPTION} checked={soul} onChange={setSoul} />
        <Stack gap="tight">
          <Heading level={3} voice="kicker">
            {GRANTS_HEADING}
          </Heading>
          <GrantsChecklist value={grants} onChange={setGrants} />
          <Text voice="quiet">{GRANTS_NOTE}</Text>
        </Stack>
        {connectionId === null ? (
          <Text voice="quiet" id={needsModel}>
            {DEN_HATCH_NEEDS_MODEL}
          </Text>
        ) : null}
        {refusal === null ? null : (
          <Text voice="gloss" role="alert" cap="prose" tone="warning">
            {refusal}
          </Text>
        )}
        <Button
          loading={hatch.isPending}
          disabled={connectionId === null}
          {...(connectionId === null ? { "aria-describedby": needsModel } : {})}
          onClick={(): void => {
            if (connectionId === null) {
              return;
            }
            // A refused pick is said beside Hatch; useHatchBuddy toasts any other refusal, such as the switch turned off.
            hatchBuddy(connectionId).catch(rethrowUnlessTrpcFailure);
          }}
        >
          {DEN_HATCH_ACTION}
        </Button>
      </Stack>
    </Card>
  );
}
