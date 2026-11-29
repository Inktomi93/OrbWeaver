import { NotificationsRoom, notificationDeliverySections } from "@orb/client/features/notifications";
import type { ChromePresentation } from "@orb/client/state";
import { useChromeRegistry } from "@orb/client/state";
import type { AppearanceSettings } from "@orb/contracts/settings/appearance";
import { CtAppearanceChannels, CtClientProviders, CtConfigGroupBody, CtUserBus, isolationRegistry } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement, ReactNode } from "react";
import { AppRoot } from "#client/routes/app-root.tsx";

/** The production app root: the shell with the socket, the user bus and every always-on room it wires beside it. */
export function AppRootStory(): ReactElement {
  return (
    <CtClientProviders>
      <AppRoot />
    </CtClientProviders>
  );
}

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
  ...notificationDeliverySections,
]);

/** The production delivery section inside the config group body, so each row carries its modified mark and Reset. */
export function NotificationDeliveryStory(): ReactElement {
  return (
    <CtClientProviders>
      <CtConfigGroupBody anchor="notifications" sections={deliverySections} />
    </CtClientProviders>
  );
}

/** The same section on the user bus, so a settings write reaches the rows as the app root delivers it. */
export function NotificationDeliveryBusStory(): ReactElement {
  return (
    <CtClientProviders>
      <CtUserBus>
        <CtConfigGroupBody anchor="notifications" sections={deliverySections} />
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
        <CtConfigGroupBody anchor="notifications" sections={deliverySections} />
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
