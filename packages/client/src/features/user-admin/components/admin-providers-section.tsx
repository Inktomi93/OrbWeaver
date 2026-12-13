// The Providers section (Settings → Admin → Providers): the deployment's admin provider rows, each with who added it and
// how many connections use it, an add door, and per-row edit and remove. It owns its reads (the rows and the account
// list that names each row's author) and its suspense boundary. Every verb behind it is `adminProcedure` plus the
// domain's own admin gate; this section is UX honesty over that floor.

import type { AdminProviderView } from "@orb/contracts/inference";
import type { UserId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Icon, Pencil, Plus } from "@orb/ui/icons";
import { Row, Section, Stack } from "@orb/ui/layout";
import { ListRow } from "@orb/ui/list-row";
import { MenuItem } from "@orb/ui/menu";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { QueryBoundary, RowActionsMenu } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQueries, useTRPC } from "#data";
import { createdStamp, DIALOG_VERBS, timeLib } from "#lib";
import { useRemoveAdminProvider } from "../hooks/use-admin-mutations.ts";
import { ADMIN_PROVIDERS_SUBCATEGORY } from "../lib/admin-providers-nav.ts";
import {
  ADMIN_ADD_PROVIDER_NAME,
  ADMIN_EDIT_PROVIDER_NAME,
  ADMIN_PROVIDERS_EMPTY,
  ADMIN_PROVIDERS_NOTE,
  ADMIN_PROVIDERS_READ_FAILURE_SUBJECT,
  adminProviderActionsName,
  adminProviderOriginText,
  adminProviderRemoveText,
  adminProviderRemoveTitle,
  adminProviderUseText,
} from "../lib/user-admin-names.ts";
import { AdminProviderDialog } from "./admin-provider-dialog.tsx";

/** The Providers section body, mounted at the admin pane's sections anchor. */
export function AdminProvidersSection({ anchorId }: { readonly anchorId: string }): ReactElement {
  return (
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={2} />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label={ADMIN_PROVIDERS_READ_FAILURE_SUBJECT} onRetry={retry} />}
    >
      <AdminProvidersBody anchorId={anchorId} />
    </QueryBoundary>
  );
}

function AdminProvidersBody({ anchorId }: { readonly anchorId: string }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const [{ data: rows }, { data: users }] = useSuspenseQueries({
    queries: [trpc.connection.adminProviders.queryOptions(), trpc.admin.listUsers.queryOptions()],
  });
  const handles = new Map<UserId, string>(users.map((user) => [user.id, user.handle]));
  const remove = useRemoveAdminProvider({ trpc, invalidation });
  // The edited row outlives the close, so the closing dialog keeps its title through the close motion.
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<AdminProviderView | undefined>(undefined);
  const openDialog = (row: AdminProviderView | undefined): void => {
    setEditing(row);
    setDialogOpen(true);
  };

  return (
    <Section container={true} divider={true} heading={ADMIN_PROVIDERS_SUBCATEGORY.label} id={anchorId}>
      <Stack gap="row">
        <Row align="center" justify="between" gap="field" wrap={true}>
          <Text cap="prose" voice="label" ink="muted">
            {ADMIN_PROVIDERS_NOTE}
          </Text>
          <Button size="sm" variant="outline" onClick={(): void => openDialog(undefined)}>
            <Icon icon={Plus} size="sm" />
            {ADMIN_ADD_PROVIDER_NAME}
          </Button>
        </Row>
        {rows.length === 0 ? (
          <Text voice="gloss" italic={true}>
            {ADMIN_PROVIDERS_EMPTY}
          </Text>
        ) : (
          <Stack gap="field">
            {rows.map((row) => (
              <ListRow
                key={row.provider.id}
                stackActions={true}
                title={row.provider.label}
                subtitle={[
                  row.provider.id,
                  row.provider.baseUrl ?? null,
                  adminProviderOriginText(row.originUserId === null ? null : (handles.get(row.originUserId) ?? null)),
                  createdStamp(timeLib, row.createdAt),
                  adminProviderUseText(row.connectionCount),
                ]
                  .filter((part) => part !== null)
                  .join(" · ")}
                actions={
                  <RowActionsMenu
                    label={adminProviderActionsName(row.provider.label)}
                    triggerSize="sm"
                    destructive={{
                      confirmLabel: "Remove",
                      description: adminProviderRemoveText(row.provider.label, row.connectionCount),
                      label: DIALOG_VERBS.remove,
                      onConfirm: (): void => remove.mutate({ providerId: row.provider.id }),
                      title: adminProviderRemoveTitle(row.provider.label),
                    }}
                  >
                    <MenuItem onClick={(): void => openDialog(row)}>
                      <Icon icon={Pencil} size="sm" />
                      {ADMIN_EDIT_PROVIDER_NAME}
                    </MenuItem>
                  </RowActionsMenu>
                }
              />
            ))}
          </Stack>
        )}
        <AdminProviderDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} />
      </Stack>
    </Section>
  );
}
