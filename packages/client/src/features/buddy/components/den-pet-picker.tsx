// The pet picker the hatch and Change pet share: the pack's creatures, one tab per category in the pack's own order, and
// one more tab for the user's own drawing. A pick is one pet across every tab.

import { BUDDY_PET_DEFAULT, BUDDY_PET_PACKS } from "@orb/contracts/buddy";
import { RadioGroupPicker, RadioGroupPickerItem } from "@orb/ui/radio-group";
import { Sprite } from "@orb/ui/sprite";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@orb/ui/tabs";
import type { ReactElement } from "react";
import { useState } from "react";
import type { OwnPetPick } from "../hooks/use-own-pet-pick.ts";
import { HATCH_PET_TABS_NAME } from "../lib/buddy-copy.ts";
import { DRAW_PET_OWN_TAB } from "../lib/fork-copy.ts";
import { HATCH_OWN_TAB, HatchOwnPanel } from "./den-hatch-own.tsx";

const PACK = BUDDY_PET_PACKS[BUDDY_PET_DEFAULT.pack];
const CREATURES = Object.entries(PACK.creatures);

function isCreature(value: unknown): value is string {
  return typeof value === "string" && Object.hasOwn(PACK.creatures, value);
}

export interface DenPetPickerProps {
  /** The picked creature; shown as the pick only while the drawing is not. */
  readonly creature: string;
  readonly onCreature: (creature: string) => void;
  readonly own: OwnPetPick;
  /** Names the pickers: the heading that labels them. */
  readonly labelledBy: string;
  readonly idPrefix: string;
  /** Whether a drawing lands on a hatched buddy the moment it is made, so the drawing form says so. */
  readonly wornAtOnce: boolean;
}

export function DenPetPicker({ creature, onCreature, own, labelledBy, idPrefix, wornAtOnce }: DenPetPickerProps): ReactElement {
  const [category, setCategory] = useState(PACK.creatures[creature]?.category ?? PACK.categories[0]);
  return (
    <Tabs value={category} onValueChange={(value): void => setCategory(typeof value === "string" ? value : category)}>
      <TabsList aria-label={HATCH_PET_TABS_NAME} track="strip">
        {PACK.categories.map((id) => (
          <TabsTab key={id} value={id} skin="pixel">
            {id}
          </TabsTab>
        ))}
        <TabsTab value={HATCH_OWN_TAB} skin="pixel">
          {DRAW_PET_OWN_TAB}
        </TabsTab>
      </TabsList>
      {PACK.categories.map((id) => (
        <TabsPanel key={id} value={id}>
          <RadioGroupPicker
            density="tile"
            aria-labelledby={labelledBy}
            value={own.wears ? null : creature}
            onValueChange={(value): void => {
              if (isCreature(value)) {
                onCreature(value);
                own.wear(false);
              }
            }}
          >
            {CREATURES.filter(([, entry]) => entry.category === id).map(([creatureId, entry]) => (
              <RadioGroupPickerItem
                key={creatureId}
                value={creatureId}
                idPrefix={`${idPrefix}-pet-${creatureId}`}
                label={entry.name}
                shape="square"
                art={<Sprite pack={entry.sprite} pose="idle" label={null} size="pixel" frame={0} />}
              />
            ))}
          </RadioGroupPicker>
        </TabsPanel>
      ))}
      <TabsPanel value={HATCH_OWN_TAB}>
        <HatchOwnPanel own={own} idPrefix={idPrefix} wornAtOnce={wornAtOnce} />
      </TabsPanel>
    </Tabs>
  );
}
