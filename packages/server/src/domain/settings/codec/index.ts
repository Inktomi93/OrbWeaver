// domain/settings/codec — the settings codec door (D376): themes, the user-settings backup and SillyTavern's
// `power_user` appearance. Pure; another domain imports this file and nothing deeper.

export { ST_POWER_USER_KEY, stAppearancePatch, stPowerUserOf } from "./st-appearance.ts";
export type { CanonicalTheme } from "./theme.ts";
export { buildThemeBackup, parseThemeFile, themeContentKey } from "./theme.ts";
export type { ParsedStTheme } from "./theme-st.ts";
export { stThemeToJson } from "./theme-st.ts";
export type { PortableUserSettings } from "./user-settings.ts";
export {
  buildUserSettingsBackup,
  parseUserSettingsBackup,
  projectShareSafe,
  SETTINGS_NOTE_PREFIX,
  SHARE_SAFE_SETTINGS_NAMESPACES,
  settingNoteLine,
} from "./user-settings.ts";
