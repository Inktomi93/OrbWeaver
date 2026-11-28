// The "Notifications" settings SECTION — one row per notification kind, each a Select of how that kind reaches the
// user: toast and inbox, inbox only, or muted. A settings-SECTION CONTRIBUTION owned by features/notifications, the
// feature whose inbox and toasts read the choice (`UserSettings.notifications.delivery`).
//
// Each change patches ONE kind (`{ delivery: { [kind]: mode } }`), never the whole map: a kind the user never set stays
// absent and keeps following the app's default for it.

import { NOTIFICATION_TYPES, resolveNotificationDelivery } from "@orb/contracts/notifications";
import { Field } from "@orb/ui/field";
import { Section } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import type { ReactElement } from "react";
import { ConfigTeachScope, QueryBoundary, SettingRow, SettingRowGroup } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { useSetNotificationDelivery } from "../hooks/use-delivery-mutations.ts";
import { DELIVERY_ITEMS, deliveryKindLabel, deliveryLeafId, NOTIFICATION_DELIVERY_SUBCATEGORY } from "../lib/notification-delivery-model.ts";

/** The Notifications section body — mounted at the chat-behavior pane's contributed-sections anchor. */
export function NotificationDeliverySection({ anchorId }: { readonly anchorId: string }): ReactElement {
  return (
    <Section divider={true} heading={NOTIFICATION_DELIVERY_SUBCATEGORY.label} id={anchorId}>
      <QueryBoundary
        resetKeys={[]}
        fallback={<SkeletonRows count={NOTIFICATION_TYPES.length} shape="line" />}
        renderError={(_error, retry): ReactElement => <QueryErrorState label="your notification settings" onRetry={retry} />}
      >
        <DeliveryRows />
      </QueryBoundary>
    </Section>
  );
}

function DeliveryRows(): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  const setDelivery = useSetNotificationDelivery({ trpc, invalidation });
  const prefs = data.config.notifications.delivery;
  return (
    <ConfigTeachScope value={{ group: "chat-behavior", sub: NOTIFICATION_DELIVERY_SUBCATEGORY }}>
      <SettingRowGroup>
        {NOTIFICATION_TYPES.map((type) => (
          <SettingRow key={type} settingId={deliveryLeafId(type)}>
            <Field label={deliveryKindLabel(type)} orientation="horizontal">
              <Select
                aria-label={deliveryKindLabel(type)}
                items={DELIVERY_ITEMS}
                value={resolveNotificationDelivery(prefs, type)}
                onValueChange={(delivery): void => {
                  if (delivery !== null) {
                    setDelivery.mutate({ section: "notifications", patch: { delivery: { [type]: delivery } } });
                  }
                }}
              />
            </Field>
          </SettingRow>
        ))}
      </SettingRowGroup>
    </ConfigTeachScope>
  );
}
