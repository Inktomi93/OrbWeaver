import { ListPaneHeaderHost } from "@orb/client/components";
import type { ListPaneHeaderView } from "@orb/client/lib";
import { NEW_CHAT_DIALOG_TITLE } from "@orb/client/lib";
import { CtIsolation } from "@orb/testkit/browser";
import { Button } from "@orb/ui/button";
import { Plus } from "@orb/ui/icons";
import { Row } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { useState } from "react";

interface HeaderStoryProps extends Pick<ListPaneHeaderView, "title" | "count"> {
  readonly withAction?: boolean;
  /** Further actions after the first, each its own wide button, so a narrow band has more than it can seat inline. */
  readonly extraActions?: number;
  readonly width?: string;
}

export function ListPaneHeaderStory({ title, count, withAction = false, extraActions = 0, width = "32rem" }: HeaderStoryProps): ReactElement {
  const [actions, setActions] = useState(0);
  const bump = (): void => setActions((value) => value + 1);
  const action = (id: string, label: string): NonNullable<ListPaneHeaderView["actions"]>[number] => ({
    id,
    inline: <Button onClick={bump}>{label}</Button>,
    menu: [{ id, label, icon: Plus, onSelect: bump }],
  });
  const view: ListPaneHeaderView = {
    title,
    ...(count === undefined ? {} : { count }),
    ...(withAction
      ? {
          actions: [
            action("new-chat", NEW_CHAT_DIALOG_TITLE),
            ...Array.from({ length: extraActions }, (_unused, index) => action(`more-${index}`, `Action ${index}`)),
          ],
        }
      : {}),
    overlay: actions === 0 ? null : <output>{`Action activated ${String(actions)}`}</output>,
  };
  return (
    <CtIsolation subject="ListPaneHeaderHost" isolates="The host renders the view it is given and reads no application data.">
      <Row align="center" justify="between" style={{ width }}>
        <ListPaneHeaderHost useView={(): ListPaneHeaderView => view} />
      </Row>
    </CtIsolation>
  );
}
