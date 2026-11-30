// The buddy's own switch and its removal, the two things the user can still do when the buddy is turned off (every other
// buddy door refuses while it is off, so the Den's off state shows only these). Delete names what goes: the buddy, its
// sessions with their files and history, its memories and its grants. Plugins already installed from it stay.

import { Button } from "@orb/ui/button";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { DestructiveAction, SettingSwitchRow } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useDeleteBuddy, useSetBuddyOn } from "../hooks/use-buddy-mutations.ts";
import {
  BUDDY_DELETE_ACTION,
  BUDDY_DELETE_CONFIRM_LABEL,
  BUDDY_DELETE_CONFIRM_TITLE,
  BUDDY_DELETE_DESCRIPTION,
  BUDDY_DELETE_HEADING,
  BUDDY_ON_DESCRIPTION,
  BUDDY_ON_LABEL,
  BUDDY_TURN_ON_LABEL,
} from "../lib/buddy-copy.ts";

/** The switch is named for what it does: off, it offers to turn the familiar on rather than saying it is on. */
export function BuddyPower(): ReactElement {
  const trpc = useTRPC();
  const setOn = useSetBuddyOn({ trpc, invalidation: useInvalidation() });
  const { data: status } = useSuspenseQuery(trpc.buddy.status.queryOptions());
  return (
    <SettingSwitchRow
      label={status.on ? BUDDY_ON_LABEL : BUDDY_TURN_ON_LABEL}
      {...(status.on ? { description: BUDDY_ON_DESCRIPTION } : {})}
      checked={status.on}
      disabled={setOn.isPending}
      onChange={(on): void => {
        // useSetBuddyOn carries its errorToast.
        setOn.mutateAsync({ on }).catch(rethrowUnlessTrpcFailure);
      }}
    />
  );
}

export function DeleteBuddy(): ReactElement {
  const trpc = useTRPC();
  const del = useDeleteBuddy({ trpc, invalidation: useInvalidation() });
  return (
    <Section level={2} kicker={BUDDY_DELETE_HEADING} data-slot="den-delete-buddy">
      <Stack gap="field">
        <Text voice="gloss" ink="muted" cap="prose">
          {BUDDY_DELETE_DESCRIPTION}
        </Text>
        <Row justify="start">
          <DestructiveAction
            trigger={
              <Button variant="ghost" tone="destructive" size="sm" loading={del.isPending}>
                {BUDDY_DELETE_ACTION}
              </Button>
            }
            confirm={{ title: BUDDY_DELETE_CONFIRM_TITLE, description: BUDDY_DELETE_DESCRIPTION, confirmLabel: BUDDY_DELETE_CONFIRM_LABEL }}
            onConfirm={(): void => {
              // useDeleteBuddy carries its errorToast.
              del.mutateAsync().catch(rethrowUnlessTrpcFailure);
            }}
          />
        </Row>
      </Stack>
    </Section>
  );
}
