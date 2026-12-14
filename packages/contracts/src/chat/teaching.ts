// What a teaching contribution reads and returns. A contribution is a foreign domain's op, so it receives
// resolved values and reads no chat table.

/** The per-chat knob reads a teaching contribution may branch on. Grows one named field per contribution that
 *  needs one, never a bag, so a new knob is a visible field and not a lookup that resolves undefined. */
export interface TeachingKnobs {
  /** Whether this chat asks the model to offer choices (the standing `:::choices` fence). */
  readonly offerChoices: boolean;
  /** Whether this chat's turns attach the `react` tool. The attach also requires {@link TeachingKnobs.reactionsEnabled}. */
  readonly charactersCanReact: boolean;
  /** The reaction plane's resolved master switch. Off silences the attribution contribution and the react attach. */
  readonly reactionsEnabled: boolean;
  /** Whether this chat's turns attach the model's image tool (`ChatMetadata.modelPictures`). */
  readonly modelPictures: boolean;
}

/** The NAMES a `names-only` macro render binds when a teach slot's host override types `{{user}}`/`{{char}}`.
 *  Chat resolves them once for the whole turn; a contribution never re-derives a protagonist. */
export interface TeachingIdentity {
  /** The active persona's name, or `undefined` when the turn has none. */
  readonly user: string | undefined;
  /** All the seated characters, joined, in a multi-character room; the single character in solo; `""` for an empty roster. */
  readonly char: string;
}
