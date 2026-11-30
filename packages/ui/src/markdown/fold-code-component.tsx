// The seal's folding code block, for a surface that reads output rather than a transcript (a console's log): a fenced
// block the renderer draws past `LOG_FOLD_LINES` lines shows its first lines and a control that shows the rest, the
// fold a log line of output takes. It replaces Streamdown's own `pre`, which only marks its code child as a block, so
// it marks the child the same way and leaves the highlighter and its controls to the code element.

import type { ElementType, ReactNode } from "react";
import { isValidElement, useState } from "react";
import type { StreamdownProps } from "streamdown";
import { Button } from "#primitives/button";
import { LOG_FOLD_LINES, LOG_FOLD_NAME, logUnfoldName } from "#primitives/log-viewer";

/** react-markdown passes the source hast node alongside the children; it is not a DOM attribute. */
interface FoldPreProps {
  readonly children?: ReactNode;
  readonly node?: unknown;
}

/** The code child Streamdown's own `pre` marks as a block; the highlighter reads `data-block`. */
interface CodeChildProps {
  readonly children?: ReactNode;
  readonly "data-block"?: string;
}

function FoldPre({ children }: FoldPreProps): ReactNode {
  const [open, setOpen] = useState(false);
  if (!isValidElement<CodeChildProps>(children)) {
    return children;
  }
  // The code element is re-rendered with the block mark rather than cloned, so the highlighter sees what it would have.
  const Code: ElementType<CodeChildProps> = children.type;
  const code = children.props.children;
  const lines = typeof code === "string" ? code.replace(/\n$/u, "").split("\n") : [];
  if (typeof code !== "string" || lines.length <= LOG_FOLD_LINES) {
    return <Code {...children.props} data-block="true" />;
  }
  return (
    <div data-slot="markdown-fold">
      <Code {...children.props} data-block="true">
        {open ? code : `${lines.slice(0, LOG_FOLD_LINES).join("\n")}\n`}
      </Code>
      <Button size="chip" variant="ghost" aria-expanded={open} onClick={(): void => setOpen(!open)} data-slot="markdown-fold-toggle">
        {open ? LOG_FOLD_NAME : logUnfoldName(lines.length)}
      </Button>
    </div>
  );
}

/** The `components` override a folding render adds over the seal's own. */
export const MARKDOWN_FOLD_CODE_COMPONENTS: NonNullable<StreamdownProps["components"]> = { pre: FoldPre };
