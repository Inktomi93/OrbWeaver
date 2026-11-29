// The Connections list's heading, read from the settings catalog so the heading, the Settings map and a spec name one string.
import { CONFIG_CATALOG, CONNECTIONS_LIST_SUB } from "@orb/contracts/settings-catalog";

/** The Connections group's list section: its settings row and its heading. It differs from the group's own name, so the group band and
 *  the row under it are two destinations with two names. */
export const CONNECTIONS_LIST_NAME = CONFIG_CATALOG.connections[CONNECTIONS_LIST_SUB].label;
