// The Node options this process launched with, captured once when this module loads. Node applied the launch value at
// startup and reads no later one, so the flag guard must judge this value; a read taken after a later `NODE_OPTIONS`
// write would answer a value Node never used.
import process from "node:process";

/** The `NODE_OPTIONS` this process started under, captured at load. */
export const launchNodeOptions: string | undefined = process.env["NODE_OPTIONS"];
