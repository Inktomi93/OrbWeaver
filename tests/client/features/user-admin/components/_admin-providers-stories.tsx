import { adminProvidersSection } from "@orb/client/features/user-admin";
import { CtClientProviders } from "@orb/testkit/browser";
import type { ReactElement } from "react";

/** The production Admin Providers contribution: the admin provider rows, their author, and the add and edit dialog. */
export function AdminProvidersStory(): ReactElement {
  return <CtClientProviders>{adminProvidersSection.body("admin-providers-subject")}</CtClientProviders>;
}
