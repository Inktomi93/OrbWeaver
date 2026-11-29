// One delivery settings SECTION — one row per notification kind of a group, each a Select of how that kind reaches the user:
// a pop-up notice and the inbox, the inbox only, or off. A settings-SECTION CONTRIBUTION body owned by features/notifications,
// the feature whose inbox and notices read the choice (`UserSettings.notifications.delivery`).
//
// The rows are the house grammar: a bound `field.SelectField` inside a `SettingRow`, so each row carries its gloss, its
// More info, its modified mark and its Reset (the leaf's `delivery.<kind>` key, `notification-delivery-model.ts`).
// The form holds every kind's EFFECTIVE choice, but a save sends only the group's kinds whose choice changed: a kind the
// user never touched stays unstored and keeps following the app's default for it. Reset writes `null` over a kind's entry,
// which is how it goes back to following that default.

import type { NotificationDelivery, NotificationType } from "@orb/contracts/notifications";
import { NOTIFICATION_DELIVERY_DEFAULTS } from "@orb/contracts/notifications";
import { notificationLeafId } from "@orb/contracts/settings-catalog";
import { Row, Section } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { ConfigTeachScope, QueryBoundary, SettingRow, SettingRowGroup } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import type { AutosaveSession } from "#forms/editor";
import { createAutosaveEntityForm, SectionSaveStatus } from "#forms/editor";
import { useSetNotificationDelivery } from "../hooks/use-delivery-mutations.ts";
import type { DeliveryGroup } from "../lib/notification-delivery-model.ts";
import { DELIVERY_ITEMS, deliveryKindLabel } from "../lib/notification-delivery-model.ts";

type DeliveryForm = Record<NotificationType, NotificationDelivery>;

const DeliveryAutosaveForm = createAutosaveEntityForm<DeliveryForm>({ defaultValues: NOTIFICATION_DELIVERY_DEFAULTS });

/** The group's kinds whose choice differs from what the user is shown now: the whole of what a save sends. */
function changedKinds(kinds: readonly NotificationType[], values: DeliveryForm, shown: DeliveryForm): Partial<DeliveryForm> {
  const changed: Partial<DeliveryForm> = {};
  for (const type of kinds) {
    if (values[type] !== shown[type]) {
      changed[type] = values[type];
    }
  }
  return changed;
}

/** A delivery section body — mounted at the notifications group's sections anchor. */
export function NotificationDeliverySection({ anchorId, group }: { readonly anchorId: string; readonly group: DeliveryGroup }): ReactElement {
  return (
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={group.kinds.length} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="your notification settings" onRetry={retry} />}
    >
      <DeliveryFormBody anchorId={anchorId} group={group} />
    </QueryBoundary>
  );
}

function DeliveryFormBody({ anchorId, group }: { readonly anchorId: string; readonly group: DeliveryGroup }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  const update = useSetNotificationDelivery({ trpc, invalidation });
  const shown: DeliveryForm = { ...NOTIFICATION_DELIVERY_DEFAULTS, ...data.config.notifications.delivery };

  const save = (values: DeliveryForm): Promise<unknown> =>
    update.mutateAsync({ section: "notifications", patch: { delivery: changedKinds(group.kinds, values, shown) } });

  return (
    <DeliveryAutosaveForm entityId={group.id} serverValues={shown} save={save}>
      {(session): ReactElement => <DeliveryBody anchorId={anchorId} group={group} session={session} />}
    </DeliveryAutosaveForm>
  );
}

function DeliveryBody({
  anchorId,
  group,
  session,
}: {
  readonly anchorId: string;
  readonly group: DeliveryGroup;
  readonly session: AutosaveSession<DeliveryForm>;
}): ReactElement {
  const { form, saveState, retrySave } = session;
  return (
    <Section container={true} divider={true} heading={group.label} id={anchorId}>
      <ConfigTeachScope value={{ group: "notifications", sub: group.subcategory }}>
        <SettingRowGroup>
          {group.kinds.map((type) => (
            <SettingRow key={type} settingId={notificationLeafId(type)}>
              <form.AppField name={type}>{(field): ReactElement => <field.SelectField label={deliveryKindLabel(type)} items={DELIVERY_ITEMS} />}</form.AppField>
            </SettingRow>
          ))}
        </SettingRowGroup>
      </ConfigTeachScope>
      <Row gap="field" align="center">
        <SectionSaveStatus id={group.sectionId} state={saveState} onRetry={retrySave} />
      </Row>
    </Section>
  );
}
