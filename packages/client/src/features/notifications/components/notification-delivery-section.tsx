// The "Delivery" settings SECTION — one row per notification kind, each a Select of how that kind reaches the user:
// a pop-up notice and the inbox, the inbox only, or off. Rows sit in kicker-led groups by who or what raises them.
// A settings-SECTION CONTRIBUTION owned by features/notifications, the feature whose inbox and notices read the choice
// (`UserSettings.notifications.delivery`).
//
// The rows are the house grammar: a bound `field.SelectField` inside a `SettingRow`, so each row carries its gloss, its
// More info, its modified mark and its Reset (the leaf's `delivery.<kind>` key, `notification-delivery-model.ts`).
// The form holds every kind's EFFECTIVE choice, but a save sends only the kinds whose choice changed: a kind the user
// never touched stays unstored and keeps following the app's default for it. Reset writes `null` over a kind's entry,
// which is how it goes back to following that default.

import type { NotificationDelivery, NotificationType } from "@orb/contracts/notifications";
import { NOTIFICATION_DELIVERY_DEFAULTS, NOTIFICATION_TYPES } from "@orb/contracts/notifications";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { ConfigTeachScope, QueryBoundary, SettingRow, SettingRowGroup } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useMultiHumanCapable, useSuspenseQuery, useTRPC } from "#data";
import type { AutosaveSession } from "#forms/editor";
import { createAutosaveEntityForm, SectionSaveStatus } from "#forms/editor";
import { useSetNotificationDelivery } from "../hooks/use-delivery-mutations.ts";
import { DELIVERY_GROUPS, DELIVERY_ITEMS, deliveryKindLabel, deliveryLeafId, NOTIFICATION_DELIVERY_SUBCATEGORY } from "../lib/notification-delivery-model.ts";

type DeliveryForm = Record<NotificationType, NotificationDelivery>;

const DeliveryAutosaveForm = createAutosaveEntityForm<DeliveryForm>({ defaultValues: NOTIFICATION_DELIVERY_DEFAULTS });

const DELIVERY_ENTITY_ID = "notification-delivery";

/** The kinds whose choice differs from what the user is shown now: the whole of what a save sends. */
function changedKinds(values: DeliveryForm, shown: DeliveryForm): Partial<DeliveryForm> {
  const changed: Partial<DeliveryForm> = {};
  for (const type of NOTIFICATION_TYPES) {
    if (values[type] !== shown[type]) {
      changed[type] = values[type];
    }
  }
  return changed;
}

/** The Delivery section body — mounted at the notifications group's sections anchor. */
export function NotificationDeliverySection({ anchorId, sectionId }: { readonly anchorId: string; readonly sectionId: string }): ReactElement {
  return (
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={NOTIFICATION_TYPES.length} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="your notification settings" onRetry={retry} />}
    >
      <DeliveryFormBody anchorId={anchorId} sectionId={sectionId} />
    </QueryBoundary>
  );
}

function DeliveryFormBody({ anchorId, sectionId }: { readonly anchorId: string; readonly sectionId: string }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  const update = useSetNotificationDelivery({ trpc, invalidation });
  const shown: DeliveryForm = { ...NOTIFICATION_DELIVERY_DEFAULTS, ...data.config.notifications.delivery };

  const save = (values: DeliveryForm): Promise<unknown> => update.mutateAsync({ section: "notifications", patch: { delivery: changedKinds(values, shown) } });

  return (
    <DeliveryAutosaveForm entityId={DELIVERY_ENTITY_ID} serverValues={shown} save={save}>
      {(session): ReactElement => <DeliveryBody anchorId={anchorId} sectionId={sectionId} session={session} />}
    </DeliveryAutosaveForm>
  );
}

function DeliveryBody({
  anchorId,
  sectionId,
  session,
}: {
  readonly anchorId: string;
  readonly sectionId: string;
  readonly session: AutosaveSession<DeliveryForm>;
}): ReactElement {
  const { form, saveState, retrySave } = session;
  const multiHumanCapable = useMultiHumanCapable();
  return (
    <Section container={true} divider={true} heading={NOTIFICATION_DELIVERY_SUBCATEGORY.label} id={anchorId}>
      <ConfigTeachScope value={{ group: "notifications", sub: NOTIFICATION_DELIVERY_SUBCATEGORY }}>
        {DELIVERY_GROUPS.filter((group) => multiHumanCapable || !group.multiHuman).map((group) => {
          const labelId = `${sectionId}-${group.id}`;
          return (
            // The visible kicker IS the announced name, the shelf-label idiom, so the two cannot drift.
            <Stack aria-labelledby={labelId} gap="field" key={group.id} role="group">
              <Text id={labelId} voice="kicker">
                {group.label}
              </Text>
              <SettingRowGroup>
                {group.kinds.map((type) => (
                  <SettingRow key={type} settingId={deliveryLeafId(type)}>
                    <form.AppField name={type}>
                      {(field): ReactElement => <field.SelectField label={deliveryKindLabel(type)} items={DELIVERY_ITEMS} />}
                    </form.AppField>
                  </SettingRow>
                ))}
              </SettingRowGroup>
            </Stack>
          );
        })}
      </ConfigTeachScope>
      <Row gap="field" align="center">
        <SectionSaveStatus id={sectionId} state={saveState} onRetry={retrySave} />
      </Row>
    </Section>
  );
}
