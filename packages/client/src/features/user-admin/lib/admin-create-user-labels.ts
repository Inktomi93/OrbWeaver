// The Users section's create-user door, read from the settings catalog so the door, the dialog, the Settings map and a spec name one string.
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";

const CREATING_USER_NAME = "Creating…";

/** The Users section's door, the create dialog's title, and its submit press by whether the write is in flight. */
export const ADMIN_CREATE_USER_NAME = CONFIG_CATALOG.admin.users.settings["create-user"].label;
export function adminCreateUserLabel(creating: boolean): string {
  return creating ? CREATING_USER_NAME : ADMIN_CREATE_USER_NAME;
}
