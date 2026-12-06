// The route a connection's route-scoped statements are edited for. A row whose server speaks several protocols states a
// quirk, a price, extra body fields and body transforms per route, so the editor names the route it writes them to.

import type { DeclaredRouteKey } from "@orb/contracts/inference";
import { sameDeclaredRoute } from "@orb/contracts/inference";
import { Button } from "@orb/ui/button";
import { Field } from "@orb/ui/field";
import { Row, Stack } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import type { FactScope, RouteChoice } from "../lib/connection-route-scope.ts";
import { FACT_SCOPES } from "../lib/connection-route-scope.ts";
import {
  CONNECTION_FACT_SCOPE_FIELD_NAME,
  CONNECTION_ROUTE_FIELD_NAME,
  factScopeLabel,
  staleRouteNote,
  staleRouteRemoveName,
} from "../lib/credentials-names.ts";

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
      description={`The endpoint quirks, the price, the extra request fields and the body fields below apply on this route only. The model facts hold on the routes "${CONNECTION_FACT_SCOPE_FIELD_NAME}" names, and the server's own settings hold on every route.`}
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

/** Where the model-fact rows write: every route, or the picked route alone. Nothing when the row has one route. */
export function ConnectionFactScopeField({
  choices,
  route,
  scope,
  busy,
  onChange,
}: {
  readonly choices: readonly RouteChoice[];
  /** The picked route's name. */
  readonly route: string;
  readonly scope: FactScope;
  readonly busy: boolean;
  readonly onChange: (scope: FactScope) => void;
}): ReactElement | null {
  if (choices.length < 2) {
    return null;
  }
  return (
    <Field
      description="A fact stated for one route holds on that route alone, over the one every route shares. The rows below show and write the place picked here."
      label={CONNECTION_FACT_SCOPE_FIELD_NAME}
    >
      <Select
        aria-label={CONNECTION_FACT_SCOPE_FIELD_NAME}
        data-slot="connection-fact-scope"
        disabled={busy}
        items={FACT_SCOPES.map((value) => ({ label: factScopeLabel(value, route), value }))}
        onValueChange={(next): void => {
          const picked = FACT_SCOPES.find((value) => value === next);
          if (picked !== undefined) {
            onChange(picked);
          }
        }}
        value={scope}
      />
    </Field>
  );
}

/** The statements the connection holds for a route its server no longer offers, each with its removal; nothing when it
 *  holds none. The door keeps such an entry as stored, so it stays until the user removes it. */
export function StaleRouteEntries({
  stale,
  busy,
  onRemove,
}: {
  readonly stale: readonly RouteChoice[];
  readonly busy: boolean;
  readonly onRemove: (route: DeclaredRouteKey) => void;
}): ReactElement | null {
  if (stale.length === 0) {
    return null;
  }
  return (
    <Stack data-slot="connection-stale-routes" gap="tight">
      {stale.map((entry) => (
        <Row align="center" gap="field" justify="between" key={entry.label} wrap={true}>
          <Text voice="gloss">{staleRouteNote(entry.label)}</Text>
          <Button disabled={busy} onClick={(): void => onRemove(entry.key)} variant="ghost">
            {staleRouteRemoveName(entry.label)}
          </Button>
        </Row>
      ))}
    </Stack>
  );
}
