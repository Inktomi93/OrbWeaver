interface ModalTitlePropsBase {
  readonly title: string; // the note trails title
}

type ModalTitleProps = ModalTitlePropsBase & (
  | {
      // Two lines of doc above
      // the switch both move with it.
      readonly truncate?: boolean; // the note trails truncate
      readonly words?: never;
    }
  | {
      readonly truncate?: never;
      readonly words?: string;
    }
);
