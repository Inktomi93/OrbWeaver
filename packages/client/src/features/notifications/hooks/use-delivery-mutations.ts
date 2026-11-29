import type { SectionPatchVars } from "#data";
import { createEntityMutation } from "#data";

// The delivery choices the user changed, written key-minimally through the settings section verb. `settingsChanged` is the
// bus event it emits, and that already refetches the settings read and the inbox, so the mutation is busDriven. The
// verb answers with the settings row, which the echo seeds so the select shows the pick before the bus tick lands.
export const useSetNotificationDelivery = createEntityMutation<SectionPatchVars<"notifications">, unknown>({
  options: (trpc) => trpc.settings.updateUserSettingsSection.mutationOptions(),
  busDriven: true,
  echo: (trpc) => trpc.settings.getUserSettings.queryKey(),
  errorToast: "Couldn't save how you're notified.",
});
