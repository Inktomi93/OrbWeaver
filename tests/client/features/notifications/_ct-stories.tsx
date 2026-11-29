import { NotificationsRoom, notificationDeliverySection } from "@orb/client/features/notifications";
import type { ChromePresentation } from "@orb/client/state";
import { useChromeRegistry } from "@orb/client/state";
import type { AppearanceSettings } from "@orb/contracts/settings/appearance";
import { CtAppearanceChannels, CtClientProviders, CtConfigGroupBody, CtUserBus, configSections, isolationRegistry } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement, ReactNode } from "react";
import { NOTIFICATION_DELIVERY_SECTION_ID } from "#client/features/notifications/lib/notification-delivery-model.ts";

function RegisteredNotifications({ presentation = "bar" }: { readonly presentation?: ChromePresentation }): ReactNode {
  const widget = useChromeRegistry()
    .list()
    .find((entry) => entry.id === "notifications-bell");
  if (widget?.behavior.kind !== "widget") {
    throw new Error("Production composition omitted the notifications widget");
  }
  return widget.behavior.body(presentation);
}

/** The same registered notification owner in its inline phone lens. */
export function NotificationActionGroupsStory({
  width,
  appearance,
  presentation,
}: {
  readonly width: number;
  readonly appearance: AppearanceSettings;
  readonly presentation: ChromePresentation;
}): ReactElement {
  return (
    <CtClientProviders>
      <CtAppearanceChannels settings={appearance}>
        <Container style={{ inlineSize: width }} data-slot="notification-action-host">
          <RegisteredNotifications presentation={presentation} />
        </Container>
      </CtAppearanceChannels>
    </CtClientProviders>
  );
}

const deliverySections = isolationRegistry("configSections", "isolates the delivery rows from the rest of the Notifications group", [
  notificationDeliverySection,
]);

/** The production delivery section inside the config group body, so each row carries its modified mark and Reset. */
export function NotificationDeliveryStory(): ReactElement {
  return (
    <CtClientProviders>
      <CtConfigGroupBody anchor={notificationDeliverySection.anchor} sections={deliverySections} />
    </CtClientProviders>
  );
}

/** The same section on the user bus, so a settings write reaches the rows as the app root delivers it. */
export function NotificationDeliveryBusStory(): ReactElement {
  return (
    <CtClientProviders>
      <CtUserBus>
        <CtConfigGroupBody anchor={notificationDeliverySection.anchor} sections={deliverySections} />
      </CtUserBus>
    </CtClientProviders>
  );
}

/** The delivery section beside the registered bell, on the socket and the inbox room the app root wires: a delivery pick and the bell it moves. */
export function NotificationDeliveryInboxStory(): ReactElement {
  return (
    <CtClientProviders>
      <CtUserBus>
        <NotificationsRoom />
        <RegisteredNotifications />
        {configSections.get(NOTIFICATION_DELIVERY_SECTION_ID).body("notification-delivery-anchor")}
      </CtUserBus>
    </CtClientProviders>
  );
}

/** The registered bell beside the socket and the inbox room the app root wires, so a frame the server sends reaches the room. */
export function NotificationToastStory(): ReactElement {
  return (
    <CtClientProviders>
      <CtUserBus>
        <NotificationsRoom />
        <RegisteredNotifications />
      </CtUserBus>
    </CtClientProviders>
  );
}

/** Mount the production widget contribution, not the shell or a copied feature assembly. */
export function NotificationInboxStory(): ReactElement {
  return (
    <CtClientProviders>
      <RegisteredNotifications />
    </CtClientProviders>
  );
}
