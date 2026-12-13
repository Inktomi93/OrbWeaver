interface CardHeadingPropsBase {
  readonly level: 2 | 3;
}

export type CardHeadingProps = CardHeadingPropsBase & (
  | {
      /** Names the card for a screen reader. */
      readonly "aria-label"?: string;
      readonly "aria-labelledby"?: never;
    }
  | {
      readonly "aria-label"?: never;
      readonly "aria-labelledby"?: string;
    }
);

interface CardHeadingPropsDraft {
  readonly "aria-label"?: string;
}
