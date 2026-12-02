// The Familiar settings group: the familiar's switches, on the app's own Settings rather than in the Den. The Den keeps
// what the familiar is and does (its room, care, stats, memories and each session's Changes); every switch and limit lives here, with
// its section's catalog teaching. Shown once the viewer has hatched a familiar on an instance that allows one. The
// familiar's row state (on, grants, context size, memory) is written through its own verbs, so only the room, the
// reactions switch, the sleep timer and the build preset claim user settings keys; `buddy.hatchPrompt` is the hatch
// prompt's own record.

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { PawPrint } from "@orb/ui/icons";
import { Text } from "@orb/ui/text";
import type { ReactElement, ReactNode } from "react";
import type { ConfigGroupDefinition, ConfigSectionContribution, SettingsKeyClaim, SettingsViewerView } from "#state";
import { configSubcategory } from "#state";
import { DenContextSize } from "../components/den-context-size.tsx";
import { DenGrants } from "../components/den-grants.tsx";
import { DenMemorySwitch } from "../components/den-memories.tsx";
import { BuddyPower, DeleteBuddy } from "../components/den-power.tsx";
import { DenPreset } from "../components/den-preset.tsx";
import { DenReactionsSwitch } from "../components/den-reactions.tsx";
import { DenRoomPicker } from "../components/den-room-picker.tsx";
import { DenSleep } from "../components/den-sleep.tsx";
import { FamiliarPersonality, FamiliarSettingSection } from "../components/familiar-setting-section.tsx";
import { FAMILIAR_SETTINGS_GROUP_LABEL } from "./buddy-copy.ts";

const hatched = (viewer: SettingsViewerView): boolean => viewer.buddyHatched;

export const familiarGroup: ConfigGroupDefinition = {
  id: "buddy",
  shelf: "user",
  label: FAMILIAR_SETTINGS_GROUP_LABEL,
  icon: PawPrint,
  description: "Your familiar's switches: whether it runs, what it may do, how its builds are sampled, what it remembers, its room and when it sleeps.",
  body: { kind: "sections" },
  when: hatched,
};

type FamiliarSub = keyof typeof CONFIG_CATALOG.buddy;

// `titled`: the part draws its own heading, so the section adds none.
function familiarSection(sub: FamiliarSub, part: () => ReactElement, titled: boolean, owns?: SettingsKeyClaim): ConfigSectionContribution {
  const nav = configSubcategory(CONFIG_CATALOG.buddy, sub);
  return {
    id: `buddy-${sub}`,
    anchor: "buddy",
    nav,
    when: hatched,
    ...(owns === undefined ? {} : { owns }),
    body: (anchorId): ReactNode => (
      <FamiliarSettingSection anchorId={anchorId} heading={titled ? null : nav.label}>
        {part()}
      </FamiliarSettingSection>
    ),
  };
}

export const familiarSections: readonly ConfigSectionContribution[] = [
  familiarSection("meet", () => <Text cap="prose">{CONFIG_CATALOG.buddy.meet.teach.summary}</Text>, false),
  familiarSection("power", () => <BuddyPower />, false),
  familiarSection("personality", () => <FamiliarPersonality />, false),
  familiarSection("grants", () => <DenGrants />, false),
  familiarSection("context", () => <DenContextSize />, true),
  familiarSection("model", () => <DenPreset />, true, { tier: "user", section: "buddy", keys: ["preset"] }),
  familiarSection("memory", () => <DenMemorySwitch />, false),
  familiarSection("reactions", () => <DenReactionsSwitch />, false, { tier: "user", section: "buddy", keys: ["reactions"] }),
  familiarSection("den", () => <DenRoomPicker />, true, { tier: "user", section: "buddy", keys: ["denRoom"] }),
  familiarSection("sleep", () => <DenSleep />, true, { tier: "user", section: "buddy", keys: ["idleMinutes"] }),
  familiarSection("remove", () => <DeleteBuddy />, true),
];
