// The provider dialog's form (Settings → Admin → Providers; UI-Arch §13.4: several fields with validation and save
// semantics, so a form factory). Button-gated: the dialog's submit runs `save`. The provider schema validates in the
// dialog's save seam, so this factory carries only the required-field floors.

import { createSavedEntityForm } from "#forms/editor";
import type { AdminProviderFormValues } from "../lib/admin-provider-model.ts";
import { ADMIN_PROVIDER_DEFAULTS } from "../lib/admin-provider-model.ts";
import { ADMIN_PROVIDER_REQUIRED_TEXT } from "../lib/user-admin-names.ts";

export const useAdminProviderForm = createSavedEntityForm<AdminProviderFormValues>({
  defaultValues: ADMIN_PROVIDER_DEFAULTS,
  options: {
    validators: {
      onDynamic: ({ value }: { value: AdminProviderFormValues }): { fields: Record<string, string> } | undefined => {
        const fields: Record<string, string> = {};
        if (value.id.trim().length === 0) {
          fields["id"] = ADMIN_PROVIDER_REQUIRED_TEXT.id;
        }
        if (value.label.trim().length === 0) {
          fields["label"] = ADMIN_PROVIDER_REQUIRED_TEXT.label;
        }
        value.routes.forEach((route, at) => {
          if (route.apis.length === 0) {
            fields[`routes[${String(at)}].apis`] = ADMIN_PROVIDER_REQUIRED_TEXT.apis;
          }
        });
        return Object.keys(fields).length > 0 ? { fields } : undefined;
      },
    },
  },
});
