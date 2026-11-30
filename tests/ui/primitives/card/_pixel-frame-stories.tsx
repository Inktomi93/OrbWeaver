import { CtIsolation } from "@orb/testkit/browser";
import { Card } from "@orb/ui/card";
import { Stack } from "@orb/ui/layout";
import type { ThemeScopeProps } from "@orb/ui/theme-scope";
import { ThemeScope } from "@orb/ui/theme-scope";
import type { ReactElement } from "react";

/** Every framed card shape and fill, inside a custom theme when `tokens` is given. */
export function PixelFrameStory({ tokens }: { readonly tokens?: ThemeScopeProps["tokens"] }): ReactElement {
  const cards = (
    <Stack gap="block" padding="block">
      <Card frame="panel">Panel frame</Card>
      <Card frame="soft" variant="soft" tone="primary">
        Soft frame
      </Card>
      <Card frame="plate">Name plate</Card>
      <Card frame="bubble">Speech bubble</Card>
      <Card>Plain card</Card>
    </Stack>
  );
  return (
    <CtIsolation subject="Card pixel frame" isolates="The pixel frame masks and their theme tint, without application state">
      {tokens === undefined ? cards : <ThemeScope tokens={tokens}>{cards}</ThemeScope>}
    </CtIsolation>
  );
}
