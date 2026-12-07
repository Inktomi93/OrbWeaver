// The words a connection write's refusal is said in, where the sentence names no draft or connection, in a module with no
// imports so a spec reads the same names the readers in ./connection-refusal.ts say.

/** The familiar's role refused because its user has not hatched one yet. */
export const BUDDY_NOT_HATCHED_REFUSAL = "Hatch your familiar before you pick its model.";
/** The familiar's role refused because the familiar is off on this server. */
export const BUDDY_DISABLED_REFUSAL = "The familiar is turned off on this server, so it can't take a model.";
/** The familiar's role refused because its user turned it off. */
export const BUDDY_OFF_REFUSAL = "Your familiar is turned off. Turn it on before you pick its model.";

/** A declared route the provider no longer has, or one stated twice: the editor read the provider's routes before they changed. */
export const DECLARED_ROUTE_REFUSAL_REASON = "This provider's routes changed after this connection was opened";
export const DECLARED_ROUTE_REFUSAL_STEP = "Close and reopen the connection to see the routes it has";
