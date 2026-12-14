// The front door of `route/`: what the executor, the forced-round probe and side generation read to address a turn to
// the route of an auto connection that carries it, and what the preset readout reads to preview that route. The
// selector's own parts stay inside the area.

export { autoRouteOf, composedTurnOf, presetRouteOf, routedChatRequest, selectChatRequest } from "./select.ts";
