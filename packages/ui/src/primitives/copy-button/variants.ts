import { tv } from "#lib";

// The copy control's frame. The row wraps, so a failed copy's field (`basis-full`) takes a whole line of
// its own in place of the subject, and the press and status follow on the next line. An empty status is
// `sr-only`: it stays in the accessibility tree (a live region must exist before its text changes) but
// takes no flex gap while there is nothing to say.
export const copyButtonVariants = tv({
  slots: {
    // The failed state caps the whole block at the prose measure: the field keeps a full line of its own
    // (a cap on the field alone would let the button wrap up beside it) without spanning a wide page.
    root: "flex flex-wrap items-center gap-field data-[state=failed]:max-inline-(--reading-measure-prose)",
    // `contents` adds no box, but the wrap rule inherits through it: the subject is machine text (a version line, a command, a link) with few
    // break points, and a flex item holds its longest unbroken run as its minimum, so at enlarged text that run held the row wider than its
    // column. `wrap-anywhere` also lowers that minimum, so the run breaks inside the column.
    subject: "contents wrap-anywhere",
    status: "empty:sr-only data-[outcome=insecure]:text-warning data-[outcome=refused]:text-warning",
    hint: "sr-only",
    // The chip's type (`Kbd size="command"`), so the field reads as the same text it replaced.
    field: "basis-full font-mono text-code leading-label",
  },
  variants: {
    // `wrap` lets the whole control fold under its row. `inline` keeps the subject, the press and the status on one line:
    // the subject truncates before the control wraps, and a failed copy takes a line of its own so the fallback field has room.
    layout: {
      wrap: {},
      inline: {
        root: "flex-nowrap max-inline-full min-inline-0 data-[state=failed]:basis-full data-[state=failed]:flex-wrap",
        subject: "block truncate min-inline-0",
      },
    },
  },
  defaultVariants: { layout: "wrap" },
});
