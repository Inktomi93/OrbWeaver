// A saved connection the editor cannot open in full: its provider is absent from the caller's registry, or its provider
// row names no server URL. Keep deletion available without asking provider-owned reads or writes that must refuse under
// D147/D265.

import { isPluginProviderId } from "@orb/contracts/inference";
import { Button } from "@orb/ui/button";
import { Container, Row, Stack } from "@orb/ui/layout";
import { Heading, Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement, RefObject } from "react";
import { useRef, useState } from "react";
import { ConfirmDialog, DetailHeader } from "#components";
import type { Invalidation, Trpc } from "#data";
import { sectionBackName, useFocusOnSwap } from "#lib";
import { openConfigTo } from "#state";
import { useRemoveConnection } from "../hooks/use-connections-mutations.ts";
import { CONNECTIONS_GROUP_LABEL } from "../lib/credentials-names.ts";

type ConnectionView = inferOutput<Trpc["connection"]["get"]>;

/** Why the editor cannot open in full: the provider is absent from the caller's registry, or its row names no server URL,
 *  which the connection cannot carry itself, so an administrator sets it on the provider. */
export type ConnectionUnavailableCause = { readonly kind: "provider-missing" } | { readonly kind: "no-server-url"; readonly providerLabel: string };

interface ConnectionEditorUnavailableProps {
  readonly connection: Pick<ConnectionView, "id" | "label" | "providerId">;
  readonly cause: ConnectionUnavailableCause;
  readonly onDone: () => void;
  readonly onRemoved: (() => void) | undefined;
  readonly finalFocus: RefObject<HTMLElement | null> | undefined;
  readonly trpc: Trpc;
  readonly invalidation: Invalidation;
}

/** Navigation shared by the available and unavailable saved-connection editors: the drilled member's own header, whose Back the shell's topbar runs on a phone. The editor autosaves, so Back is its one way out, as in every other autosaving drill-in. */
export function ConnectionEditorHeader({ label, onDone }: { readonly label: string; readonly onDone: () => void }): ReactElement {
  return <DetailHeader back={{ label: sectionBackName(CONNECTIONS_GROUP_LABEL), onClick: onDone }} title={label} />;
}

/** Says why the saved connection cannot run, and keeps removal available. */
export function ConnectionEditorUnavailable({
  connection,
  cause,
  onDone,
  onRemoved,
  finalFocus,
  trpc,
  invalidation,
}: ConnectionEditorUnavailableProps): ReactElement {
  const remove = useRemoveConnection({ trpc, invalidation, failureShownInline: "the remove-connection confirm's alert line" });
  const removed = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useFocusOnSwap(rootRef);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { title, reason } = unavailableCopy(connection.providerId, cause);

  return (
    <Container name="connection-editor">
      <Stack data-cause={cause.kind} data-slot="connection-editor-unavailable" focusTarget={true} gap="block" ref={rootRef} tabIndex={-1}>
        <ConnectionEditorHeader label={connection.label} onDone={onDone} />

        <Stack gap="row">
          <Heading level={2} voice="label">
            {title}
          </Heading>
          <Text cap="prose" prose={true}>
            {reason}
          </Text>
          <Stack gap="tight">
            <Text voice="gloss">Saved provider</Text>
            <Text voice="code">{connection.providerId}</Text>
          </Stack>
          <Row wrap={true} gap="field">
            {cause.kind === "provider-missing" && isPluginProviderId(connection.providerId) ? (
              <Button variant="outline" onClick={(): void => openConfigTo("plugins", "installed")}>
                Manage plugins
              </Button>
            ) : null}
            <Button tone="destructive" onClick={(): void => setConfirmOpen(true)}>
              Remove connection
            </Button>
          </Row>
          <ConfirmDialog
            confirmLabel="Remove"
            description="This removes the saved connection and unsets any model roles that use it. Past messages keep their attribution, and any saved key remains under Saved keys. This can't be undone."
            {...(finalFocus === undefined ? {} : { finalFocus })}
            onConfirm={async (): Promise<void> => {
              await remove.mutateAsync({ connectionId: connection.id });
              removed.current = true;
            }}
            onOpenChange={(open): void => {
              setConfirmOpen(open);
              if (!open && removed.current) {
                removed.current = false;
                (onRemoved ?? onDone)();
              }
            }}
            open={confirmOpen}
            title={`Remove "${connection.label}"?`}
          />
        </Stack>
      </Stack>
    </Container>
  );
}

function unavailableCopy(providerId: string, cause: ConnectionUnavailableCause): { readonly title: string; readonly reason: string } {
  if (cause.kind === "no-server-url") {
    return {
      title: "Server URL needed",
      reason: `${cause.providerLabel} names no server URL, so this connection can't run and its model can't be read. An administrator sets the URL on that provider under Providers; this connection works once it has one.`,
    };
  }
  return {
    title: "Provider unavailable",
    reason: isPluginProviderId(providerId)
      ? "No enabled plugin on your account currently supplies this provider. This connection can't run or be edited until you enable that provider again."
      : "This provider is no longer registered on this server. This connection can't run or be edited until the provider is restored.",
  };
}
