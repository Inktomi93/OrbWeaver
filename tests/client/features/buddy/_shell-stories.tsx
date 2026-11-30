import { openBuddySession, setActiveSection, useConfigTarget } from "@orb/client/state";
import type { BuddyBranchId } from "@orb/kit/ids";
import { CtClientProviders } from "@orb/testkit/browser";
import type { ThemeScopeProps } from "@orb/ui/theme-scope";
import { ThemeScope } from "@orb/ui/theme-scope";
import type { ReactElement } from "react";
import { useLayoutEffect } from "react";
import { AppRoot } from "#client/routes/app-root.tsx";

// The Den opens before the shell's first paint, as the rail's Den entry opens it; a deep link opens it on its session.
function OpenDen({ deepLink }: { readonly deepLink: BuddyBranchId | undefined }): null {
  useLayoutEffect(() => {
    if (deepLink === undefined) {
      setActiveSection("den");
    } else {
      openBuddySession(deepLink, "changes");
    }
  }, [deepLink]);
  return null;
}

/** The settings landing a control in the Den asked for, read off the store the shell's settings pane lands from. */
function ConfigTargetReadout(): ReactElement {
  const target = useConfigTarget();
  return (
    <output data-slot="config-target-readout" data-config-target={target === null ? "" : [target.group, target.sub ?? "", target.setting ?? ""].join("/")} />
  );
}

/** The production app root on the Den, on the shell's own panes: its list, its terminal and the familiar's pane. The
 *  viewport is the test's (`denViewport`); a deep link opens the Den the way a build notice's Open does, and `tokens`
 *  wraps it in a user's custom theme. */
export function DenStory({ deepLink, tokens }: { readonly deepLink?: BuddyBranchId; readonly tokens?: ThemeScopeProps["tokens"] }): ReactElement {
  const app = (
    <>
      <ConfigTargetReadout />
      <OpenDen deepLink={deepLink} />
      <AppRoot />
    </>
  );
  return <CtClientProviders>{tokens === undefined ? app : <ThemeScope tokens={tokens}>{app}</ThemeScope>}</CtClientProviders>;
}

/** The production app root, where the hatch prompt mounts and the rail wears the Den's state. */
export function BuddyShellStory(): ReactElement {
  return (
    <CtClientProviders>
      <AppRoot />
    </CtClientProviders>
  );
}
