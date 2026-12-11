// The canonical config-group registry, in its own `compose/` sibling (the `config-sections.ts` precedent): the door
// hands it to `makeConfigSection` and binds it for the palette, and a test reads the same module.

import { CONFIG_GROUP_IDS } from "@orb/contracts/settings-catalog";
import { automationGroup } from "#features/automation";
import { familiarGroup } from "#features/buddy";
import { appearanceGroup, chatBehaviorGroup } from "#features/config";
import { connectionsGroup } from "#features/credentials";
import { notificationsGroup } from "#features/notifications";
import { personasGroup } from "#features/persona";
import { pluginsGroup } from "#features/plugin";
import { regexGroup } from "#features/regex";
import { rosterGroup } from "#features/roster-preset";
import { aboutGroup, adminGroup } from "#features/user-admin";
import { wordListsGroup } from "#features/word-lists";
import { backupGroup, workloadsGroup } from "#features/workloads";
import { worldInfoGroup } from "#features/world-info";
import { createRegistry } from "#lib";

/** The canonical settings vocabulary shared by every authenticated mount. */
export const configGroups = createRegistry("config-groups", CONFIG_GROUP_IDS, {
  personas: personasGroup,
  appearance: appearanceGroup,
  "chat-behavior": chatBehaviorGroup,
  notifications: notificationsGroup,
  workloads: workloadsGroup,
  backup: backupGroup,
  connections: connectionsGroup,
  automation: automationGroup,
  admin: adminGroup,
  about: aboutGroup,
  regex: regexGroup,
  wordLists: wordListsGroup,
  worldInfo: worldInfoGroup,
  rosterPreset: rosterGroup,
  plugins: pluginsGroup,
  buddy: familiarGroup,
});
