// The words of the buddy's approval cards (D364): the Settings review of a session's proposal items and the Den's chat
// area read the same cards, so a spec reads the same names the cards render. A zero-import module.

/** What a card is, by the kind of change it holds. A kind added to the proposal kinds fails `tsc` in the card until it has a word. */
export const BUDDY_CARD_KIND_LABEL = {
  rule: "New automation rule",
  settings: "Setting change",
  connection: "New connection",
  instanceSettings: "Instance setting change",
} as const;

export const BUDDY_CARD_APPLY = "Apply";
export const BUDDY_CARD_REJECT = "Reject";

/** The accessible names of a card's two buttons: the change they answer, since a list holds many cards. */
export const buddyCardApplyName = (title: string): string => `${BUDDY_CARD_APPLY}: ${title}`;
export const buddyCardRejectName = (title: string): string => `${BUDDY_CARD_REJECT}: ${title}`;

/** A rule is born switched off, and applying the card is what switches it on. */
export const BUDDY_CARD_RULE_NOTE = "This rule is created switched off. Applying it switches it on.";

/** The label over the familiar's own description of a change, which sits beside the host's view and never replaces it. */
export const BUDDY_CARD_SAYS_LABEL = "Your familiar says";

/** A rule action that costs a model call each time the rule fires, named by what it does. */
export const buddyCardSpendLine = (does: string): string => `Each time it fires, it will ${does}, which spends a model call.`;

/** A rule action that hands control to a plugin tool: its effect is the plugin's own code, so the card names the tool and its reach. */
export const buddyCardToolLine = (tool: string): string =>
  `Each time it fires, it will run the plugin tool "${tool}", which can reach the network and spend a model call.`;

/** What an instance setting card says it changes: every account on the server, not the viewer's own settings. */
export const BUDDY_CARD_INSTANCE_NOTE = "This changes the whole server, for every account on it.";

/** What applying a connection adds, and who types its key. The buddy never holds a key. */
export const BUDDY_CARD_KEY_NOTE = {
  required: "It needs a key. You add it in the connection's own form after you apply; your familiar never sees it.",
  optional: "It may take a key. You add it in the connection's own form after you apply; your familiar never sees it.",
  none: "It needs no key.",
} as const;

/** The words a setting's value is printed in: a switch reads On or Off, and a setting with no value reads as unset. */
export const BUDDY_CARD_VALUE_WORD = { on: "On", off: "Off", unset: "Not set" } as const;

/** The line under a card's change: where the connection's requests go. */
export const buddyCardEndpointLine = (endpoint: string): string => `Its requests go to ${endpoint}.`;
