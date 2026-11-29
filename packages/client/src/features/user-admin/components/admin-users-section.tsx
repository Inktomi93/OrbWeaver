// The Users section (Settings → Admin → Users). Mounts the create/sessions/reset-password dialogs once,
// keyed to the target row; owns the row-verb mutations, the dialog open-state and the list's sort pick. Self/owner/agent
// affordance rules live in admin-user-row.tsx.
//
// A settings-SECTION CONTRIBUTION at the `admin` anchor since SET-SEAMS stage 3, owned by user-admin: it
// owns its own read (admin.listUsers + the viewer, which the retired pane surface used to hand down) and its
// own suspense boundary. Every verb behind it is adminProcedure + requireAdmin/requireOwner — this section
// is UX honesty over that floor, and its error state says so.

import type { UserRole } from "@orb/contracts/identity";
import { userRoleSatisfies } from "@orb/contracts/identity";
import type { Handle, UserId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Icon, UserPlus } from "@orb/ui/icons";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useRef, useState } from "react";
import { QueryBoundary, useFirstBootRows } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQueries, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure, testId } from "#lib";
import { confirmedAction } from "#src/components/confirmed-action.ts";
import { useSetEnabled, useSetRole } from "../hooks/use-admin-mutations.ts";
import { ADMIN_CREATE_USER_NAME } from "../lib/admin-create-user-labels.ts";
import { ADMIN_USER_SORT_ITEMS, sortAdminUsers } from "../lib/admin-model.ts";
import { ADMIN_USERS_SUBCATEGORY } from "../lib/admin-users-nav.ts";
import type { AdminUserSort } from "../lib/user-admin-names.ts";
import { ADMIN_USERS_SORT_NAME } from "../lib/user-admin-names.ts";
import { AdminCreateUserDialog } from "./admin-create-user-dialog.tsx";
import { AdminResetPasswordDialog } from "./admin-reset-password-dialog.tsx";
import { AdminUserRow } from "./admin-user-row.tsx";
import { AdminUserSessionsDialog } from "./admin-user-sessions-dialog.tsx";

interface UserTarget {
  readonly userId: UserId;
  readonly handle: Handle;
}

/** The Users section body — mounted at the admin pane's sections anchor. */
export function AdminUsersSection({ anchorId }: { readonly anchorId: string }): ReactElement {
  const firstBootRows = useFirstBootRows({ wide: 2, narrow: 3 });
  return (
    // RESERVED (#1098) — an admin section that settles into the account table — the tallest block on the pane.
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={4} />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="the admin panel: it's available to administrators only" onRetry={retry} />}
      reserveRows={firstBootRows}
      reserveKey="config.admin.users"
    >
      <AdminUsersBody anchorId={anchorId} />
    </QueryBoundary>
  );
}

function AdminUsersBody({ anchorId }: { readonly anchorId: string }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const [{ data: users }, { data: viewer }] = useSuspenseQueries({
    queries: [trpc.admin.listUsers.queryOptions(), trpc.sessions.me.queryOptions()],
  });
  const viewerIsOwner = userRoleSatisfies(viewer.globalRole, "owner");
  const setRole = useSetRole({ trpc, invalidation });
  const setEnabled = useSetEnabled({ trpc, invalidation });

  const [sort, setSort] = useState<AdminUserSort>("created");
  const [createOpen, setCreateOpen] = useState(false);
  const [sessionsFor, setSessionsFor] = useState<UserTarget | null>(null);
  const [resetFor, setResetFor] = useState<UserTarget | null>(null);
  const rolePendingRef = useRef(new Set<UserId>());
  const enabledPendingRef = useRef(new Set<UserId>());
  const [rolePendingIds, setRolePendingIds] = useState<ReadonlySet<UserId>>(new Set<UserId>());
  const [enabledPendingIds, setEnabledPendingIds] = useState<ReadonlySet<UserId>>(new Set<UserId>());

  const changeRole = (userId: UserId, role: UserRole): void => {
    if (rolePendingRef.current.has(userId)) {
      return;
    }
    rolePendingRef.current.add(userId);
    setRolePendingIds(new Set(rolePendingRef.current));
    void setRole
      .mutateAsync({ userId, role })
      .catch(rethrowUnlessTrpcFailure)
      .finally(() => {
        rolePendingRef.current.delete(userId);
        setRolePendingIds(new Set(rolePendingRef.current));
      });
  };

  const changeEnabled = (userId: UserId, enabled: boolean): void => {
    if (enabledPendingRef.current.has(userId)) {
      return;
    }
    enabledPendingRef.current.add(userId);
    setEnabledPendingIds(new Set(enabledPendingRef.current));
    void setEnabled
      .mutateAsync({ userId, enabled })
      .catch(rethrowUnlessTrpcFailure)
      .finally(() => {
        enabledPendingRef.current.delete(userId);
        setEnabledPendingIds(new Set(enabledPendingRef.current));
      });
  };

  return (
    <Section container={true} divider={true} heading={ADMIN_USERS_SUBCATEGORY.label} id={anchorId}>
      <Stack gap="row" data-testid={testId("adminUsersSection")}>
        <Row align="center" justify="between" wrap={true}>
          <Text voice="label" ink="muted">
            {users.length} {users.length === 1 ? "account" : "accounts"}
          </Text>
          <Select
            aria-label={ADMIN_USERS_SORT_NAME}
            // `hug` keeps the field at its value's width, so the count and the create door keep the row.
            layout="hug"
            items={ADMIN_USER_SORT_ITEMS}
            onValueChange={(value): void => {
              if (value !== null) {
                setSort(value);
              }
            }}
            value={sort}
          />
          <Button size="sm" data-testid={testId("adminCreateUserButton")} onClick={(): void => setCreateOpen(true)}>
            <Icon icon={UserPlus} size="sm" />
            {ADMIN_CREATE_USER_NAME}
          </Button>
        </Row>

        <Stack gap="field">
          {sortAdminUsers(users, sort).map((user) => (
            <AdminUserRow
              key={user.id}
              user={user}
              isSelf={user.id === viewer.userId}
              viewerIsOwner={viewerIsOwner}
              rolePending={rolePendingIds.has(user.id)}
              enabledPending={enabledPendingIds.has(user.id)}
              onSetRole={(role: UserRole): void => changeRole(user.id, role)}
              onSetEnabled={(enabled: boolean): void => changeEnabled(user.id, enabled)}
              onOpenSessions={(): void => setSessionsFor({ userId: user.id, handle: user.handle })}
              onResetPassword={confirmedAction((): void => setResetFor({ userId: user.id, handle: user.handle }))}
            />
          ))}
        </Stack>

        <AdminCreateUserDialog open={createOpen} onOpenChange={setCreateOpen} viewerIsOwner={viewerIsOwner} />

        {sessionsFor === null ? null : (
          <AdminUserSessionsDialog
            userId={sessionsFor.userId}
            handle={sessionsFor.handle}
            open={true}
            onOpenChange={(open): void => {
              if (!open) {
                setSessionsFor(null);
              }
            }}
          />
        )}

        {resetFor === null ? null : (
          <AdminResetPasswordDialog
            userId={resetFor.userId}
            handle={resetFor.handle}
            open={true}
            onOpenChange={(open): void => {
              if (!open) {
                setResetFor(null);
              }
            }}
          />
        )}
      </Stack>
    </Section>
  );
}
