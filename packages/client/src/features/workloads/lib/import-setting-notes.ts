// The name a restored-settings note gives a setting. The server reports the path in the settings blob (`chat.autoSwipe`,
// or deeper inside one setting's value); the readable names live in the client's settings registry, so the path is
// looked up there. A path no registered setting writes reads as the path itself.

import type { ConfigSubcategory } from "#state";
import { configSettingLabel } from "#state";

/** The label of the setting that stores `path`, or of the setting whose value holds it: the longest leading part of the path
 *  that a registered leaf writes. A leaf's key is the path below its section's settings section, or the whole path. */
export function settingNoteLabel(path: string, sections: readonly ConfigSubcategory[]): string {
  const segments = path.split(".");
  for (let length = segments.length; length >= 1; length -= 1) {
    const whole = segments.slice(0, length).join(".");
    const below = segments.slice(1, length).join(".");
    for (const section of sections) {
      const leaf = section.settings?.find((candidate) => candidate.key === whole || (section.settingsSection === segments[0] && candidate.key === below));
      if (leaf?.key !== undefined) {
        return configSettingLabel(section, leaf.key);
      }
    }
  }
  return path;
}
