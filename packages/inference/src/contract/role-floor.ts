// The brand a role-floored history carries, so a backend lays out only a history the floor step made legal.

import type { ChatHistoryMessage } from "#src/contract/chat.ts";

declare const flooredHistoryBrand: unique symbol;

/** A history the role-floor step made legal for its route. Only `roleFloorTurnOf` mints one, so a backend cannot lay
 *  out a prompt from a history the step never saw. */
export type FlooredHistory = readonly ChatHistoryMessage[] & { readonly [flooredHistoryBrand]: true };
