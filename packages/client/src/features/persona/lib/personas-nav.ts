// The Personas group's nav entries — the ONE `ConfigSubcategory` per registered section, shared by the
// contribution def and the section body's anchor stamp, so a LIST row can never address an anchor no section
// renders. Two sections: the list and the notifications switch.
//
// The list's leaves are search LEAVES of the section that contains them (fork F-14): the editor (a row's own
// inline expansion) and the persona CONCEPTS — the crown, the start order, the pin, connections, placement,
// restamp, the SillyTavern map. A concept leaf has no row of its own; a search landing scrolls to the list and
// the teacher shows its lesson, so search finds "{{user}}", "pin" or "sillytavern" here.

import { CONFIG_CATALOG, PERSONA_LIST_SUB } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory, openConfigTo } from "#state";
import {
  renderConnectionsLearn,
  renderCrownLearn,
  renderMarksLearn,
  renderPinLearn,
  renderPlacementLearn,
  renderRestampLearn,
  renderSillyTavernLearn,
  renderStartOrderLearn,
} from "../components/persona-learn.tsx";

export const PERSONA_NOTIFICATIONS_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.personas, "notifications");

export const PERSONA_LIST_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.personas, PERSONA_LIST_SUB, {
  teach: { more: renderMarksLearn },
  leaves: {
    "default-persona": {
      teach: {
        more: renderCrownLearn,
        overriddenBy: [
          { label: "A persona connected to the character", open: (): void => openConfigTo("personas", PERSONA_LIST_SUB, "connected-characters") },
          { label: "A saved roster's persona", open: (): void => openConfigTo("rosterPreset") },
        ],
      },
    },
    "new-chat-start": { teach: { more: renderStartOrderLearn } },
    "persona-pin": { teach: { more: renderPinLearn } },
    "connected-characters": { teach: { more: renderConnectionsLearn } },
    "placement-and-lore": { teach: { more: renderPlacementLearn } },
    "restamp-and-reattribute": { teach: { more: renderRestampLearn } },
    "coming-from-sillytavern": { teach: { more: renderSillyTavernLearn } },
  },
});
