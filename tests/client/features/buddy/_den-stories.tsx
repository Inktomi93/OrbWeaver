import { ConfigSectionRegistryProvider, openBuddySession, useConfigTarget, useSectionRegistry } from "@orb/client/state";
import type { BuddyBranchId } from "@orb/kit/ids";
import { CtClientProviders, configSections } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ThemeScopeProps } from "@orb/ui/theme-scope";
import { ThemeScope } from "@orb/ui/theme-scope";
import type { ReactElement } from "react";
import { useEffect } from "react";

function DenContent({ deepLink }: { readonly deepLink: BuddyBranchId | undefined }): ReactElement {
  const content = useSectionRegistry().get("den").content;
  // The deep link a build notice's Open fires, before the Den reads which session to show.
  useEffect(() => {
    if (deepLink !== undefined) {
      openBuddySession(deepLink, "workshop");
    }
  }, [deepLink]);
  if (typeof content !== "function") {
    throw new Error("the Den section must provide its production content");
  }
  return <>{content()}</>;
}

/** The settings landing a control in the Den asked for, read off the store the shell's settings pane lands from. */
function ConfigTargetReadout(): ReactElement {
  const target = useConfigTarget();
  return (
    <output data-slot="config-target-readout" data-config-target={target === null ? "" : [target.group, target.sub ?? "", target.setting ?? ""].join("/")} />
  );
}

/** The composed Den section's production content at a fixed width, optionally opened through a build notice's deep link,
 *  and inside a user's custom theme when `tokens` is given. */
export function DenStory({
  width,
  deepLink,
  tokens,
}: {
  readonly width: number;
  readonly deepLink?: BuddyBranchId;
  readonly tokens?: ThemeScopeProps["tokens"];
}): ReactElement {
  const den = (
    <Container data-slot="den-subject" style={{ inlineSize: width }}>
      <ConfigTargetReadout />
      <DenContent deepLink={deepLink} />
    </Container>
  );
  // The app's own settings sections, which name each setting's values the way its control does.
  return (
    <CtClientProviders>
      <ConfigSectionRegistryProvider value={configSections}>
        {tokens === undefined ? den : <ThemeScope tokens={tokens}>{den}</ThemeScope>}
      </ConfigSectionRegistryProvider>
    </CtClientProviders>
  );
}
