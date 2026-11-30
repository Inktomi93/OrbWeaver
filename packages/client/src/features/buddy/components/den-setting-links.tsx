// The places in Settings your familiar pointed you at in chat, one card each. The `link_setting` tool tells the model the
// chat shows its answer as a card that opens the place; this is that card. Opening one lands the app on that section or
// setting, the way every other "go to this setting" door does.

import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { openConfigTo } from "#state";
import { DEN_CHAT_LINK_OPEN, DEN_CHAT_LINKS_HEADING, denOpenSettingName } from "../lib/buddy-copy.ts";
import type { DenSettingLink } from "../lib/den-model.ts";

export function DenSettingLinks({ links }: { readonly links: readonly DenSettingLink[] }): ReactElement | null {
  if (links.length === 0) {
    return null;
  }
  return (
    <Section level={2} kicker={DEN_CHAT_LINKS_HEADING} data-slot="den-setting-links">
      <Stack role="list" aria-label={DEN_CHAT_LINKS_HEADING} gap="row">
        {links.map((link) => (
          <Card role="listitem" key={[link.group, link.sub, link.setting ?? ""].join(".")} frame="soft">
            <Row align="center" justify="between" gap="row" wrap={true}>
              <Text voice="label" truncate={true}>
                {link.label}
              </Text>
              <Button
                size="sm"
                variant="outline"
                aria-label={denOpenSettingName(link.label)}
                onClick={(): void => openConfigTo(link.group, link.sub, link.setting)}
              >
                {DEN_CHAT_LINK_OPEN}
              </Button>
            </Row>
          </Card>
        ))}
      </Stack>
    </Section>
  );
}
