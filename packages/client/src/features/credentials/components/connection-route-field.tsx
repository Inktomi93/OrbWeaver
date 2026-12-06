// The route a connection's route-scoped statements are edited for. A row whose server speaks several protocols states a
// quirk, a price, extra body fields and body transforms per route, so the editor names the route it writes them to.

import type { DeclaredRouteKey } from "@orb/contracts/inference";
import { sameDeclaredRoute } from "@orb/contracts/inference";
import { Field } from "@orb/ui/field";
import { Select } from "@orb/ui/select";
import type { ReactElement } from "react";
import type { RouteChoice } from "../lib/connection-route-scope.ts";
import { CONNECTION_ROUTE_FIELD_NAME } from "../lib/credentials-names.ts";

/** The route picker, or nothing when the row has one route: one route is no choice. */
export function ConnectionRouteField({
  choices,
  route,
  busy,
  onChange,
}: {
  readonly choices: readonly RouteChoice[];
  readonly route: DeclaredRouteKey;
  readonly busy: boolean;
  readonly onChange: (route: DeclaredRouteKey) => void;
}): ReactElement | null {
  if (choices.length < 2) {
    return null;
  }
  const at = choices.findIndex((choice) => sameDeclaredRoute(choice.key, route));
  return (
    <Field
      description="The endpoint quirks, the price, the extra request fields and the body fields below apply on this route only. What the model is and the server's own settings hold on every route."
      label={CONNECTION_ROUTE_FIELD_NAME}
    >
      <Select
        aria-label={CONNECTION_ROUTE_FIELD_NAME}
        disabled={busy}
        items={choices.map((choice, index) => ({ label: choice.label, value: String(index) }))}
        onValueChange={(next): void => {
          const picked = choices[Number(next)];
          if (picked !== undefined) {
            onChange(picked.key);
          }
        }}
        value={String(Math.max(at, 0))}
      />
    </Field>
  );
}
