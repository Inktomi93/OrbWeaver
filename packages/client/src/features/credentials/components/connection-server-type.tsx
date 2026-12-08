// The connection editor's "What is it?" section for a connection on the user's own server: the add dialog's picker, set
// from what the connection states, else from what detection named. A pick is not written at once: the section says what
// it changes (protocols, the routes stated by hand, statements that stop being read), and Save writes it with the server
// verb lending the new type's routes. The user's pick wins over detection.

import type { BehavedAs, ConnectionApi, DeclaredCapability, ProviderDef, ProviderId } from "@orb/contracts/inference";
import { Button } from "@orb/ui/button";
import { Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";
import { needsBaseUrl } from "../lib/add-connection-form-model.ts";
import { serverTypeChangeOf, shownServerType } from "../lib/connection-server-type-model.ts";
import { SERVER_TYPE_EDITOR_COPY, SERVER_TYPE_FOCUS_PATH } from "../lib/credentials-names.ts";
import { ServerTypePicker } from "./add-connection-own-server.tsx";

export interface ConnectionServerTypeProps {
  readonly provider: ProviderDef;
  readonly declared: DeclaredCapability | null;
  /** The connection's Protocol pin. */
  readonly api: ConnectionApi;
  /** The server the connection reads its facts from: the picked type, else what detection named. */
  readonly behavedAs: BehavedAs | undefined;
  readonly busy: boolean;
  /** The editor's write. It returns focus to the node registered under {@link SERVER_TYPE_FOCUS_PATH} once it settles. */
  readonly onPatch: (part: { readonly declared: DeclaredCapability | null; readonly api?: ConnectionApi }, focusPath: string) => void;
  readonly register: (path: string, node: HTMLElement | null) => void;
}

export function ConnectionServerType({ provider, declared, api, behavedAs, busy, onPatch, register }: ConnectionServerTypeProps): ReactElement | null {
  const [picked, setPicked] = useState<ProviderId | "" | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    register(SERVER_TYPE_FOCUS_PATH, trigger.current);
    return (): void => register(SERVER_TYPE_FOCUS_PATH, null);
  }, [register]);
  if (!needsBaseUrl(provider)) {
    return null;
  }
  const shown = shownServerType(provider, picked, declared, behavedAs?.providerId);
  const change = shown === (declared?.serverType ?? "") ? null : serverTypeChangeOf(provider, declared, api, shown);
  return (
    <Stack data-slot="connection-editor-server-type" gap="tight">
      <ServerTypePicker
        description={SERVER_TYPE_EDITOR_COPY.hint}
        disabled={busy}
        onValueChange={setPicked}
        provider={provider}
        triggerRef={trigger}
        value={shown}
      />
      {change === null ? null : (
        <Stack data-slot="connection-server-type-change" gap="tight">
          <Text voice="label">{SERVER_TYPE_EDITOR_COPY.changesTitle}</Text>
          {change.lines.map((line) => (
            <Text cap="prose" key={line} prose={true} voice="gloss">
              {line}
            </Text>
          ))}
          {change.keeps ? (
            <Text cap="prose" prose={true} voice="gloss">
              {SERVER_TYPE_EDITOR_COPY.keeps}
            </Text>
          ) : null}
          <Row gap="field">
            <Button disabled={busy} onClick={(): void => onPatch(change.patch, SERVER_TYPE_FOCUS_PATH)} size="sm" variant="outline">
              {SERVER_TYPE_EDITOR_COPY.save}
            </Button>
            <Button disabled={busy} onClick={(): void => setPicked(declared?.serverType ?? "")} size="sm" variant="ghost">
              {SERVER_TYPE_EDITOR_COPY.cancel}
            </Button>
          </Row>
        </Stack>
      )}
    </Stack>
  );
}
