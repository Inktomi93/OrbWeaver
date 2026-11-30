// Delete the session on show: its workspace, its files and its history go, and the Den falls back to the newest session
// left. The confirm names the session, because the Den shows one at a time and the control sits beside the picker.

import type { BuddyBranchId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import type { ReactElement } from "react";
import { DestructiveAction } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useDeleteBuddySession } from "../hooks/use-buddy-mutations.ts";
import { SESSION_DELETE_ACTION, SESSION_DELETE_CONFIRM_LABEL, SESSION_DELETE_DESCRIPTION, sessionDeleteTitle } from "../lib/buddy-copy.ts";

export function DeleteSession({ session }: { readonly session: { readonly id: BuddyBranchId; readonly name: string } }): ReactElement {
  const trpc = useTRPC();
  const del = useDeleteBuddySession({ trpc, invalidation: useInvalidation() });
  return (
    <DestructiveAction
      trigger={
        <Button variant="outline" tone="destructive" size="sm" loading={del.isPending}>
          {SESSION_DELETE_ACTION}
        </Button>
      }
      confirm={{ title: sessionDeleteTitle(session.name), description: SESSION_DELETE_DESCRIPTION, confirmLabel: SESSION_DELETE_CONFIRM_LABEL }}
      onConfirm={(): void => {
        // useDeleteBuddySession carries its errorToast.
        del.mutateAsync({ sessionId: session.id }).catch(rethrowUnlessTrpcFailure);
      }}
    />
  );
}
