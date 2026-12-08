// The connection editor's Protocol pin: the add dialog's choices (`protocolPinItems`), written at once because a pin
// changes no other statement. The server's own protocols are the pickable set; a connection with one has no choice to make.

import type { ConnectionApi, DeclaredCapability, ProviderDef } from "@orb/contracts/inference";
import { coherentApis, withOwnRoutes } from "@orb/contracts/inference";
import { Field } from "@orb/ui/field";
import { Select } from "@orb/ui/select";
import type { ReactElement } from "react";
import { protocolPinItems } from "../lib/add-connection-form-model.ts";
import { PROTOCOL_PIN_COPY, PROTOCOL_PIN_FIELD_NAME } from "../lib/credentials-names.ts";

export function ConnectionProtocolPin({
  provider,
  declared,
  api,
  busy,
  onChange,
}: {
  readonly provider: ProviderDef;
  readonly declared: DeclaredCapability | null;
  /** The connection's Protocol pin. */
  readonly api: ConnectionApi;
  readonly busy: boolean;
  readonly onChange: (next: ConnectionApi) => void;
}): ReactElement | null {
  const apis = coherentApis(withOwnRoutes(provider, declared));
  if (apis.length < 2) {
    return null;
  }
  const items = protocolPinItems(apis);
  return (
    <Field description={PROTOCOL_PIN_COPY.hint} disabled={busy} label={PROTOCOL_PIN_FIELD_NAME}>
      <Select
        aria-label={PROTOCOL_PIN_FIELD_NAME}
        items={items}
        onValueChange={(next): void => {
          const picked = items.find((item) => item.value === next);
          if (picked !== undefined) {
            onChange(picked.value);
          }
        }}
        value={api}
      />
    </Field>
  );
}
