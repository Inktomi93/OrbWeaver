// The Node options this process launched with. This module loads no `.env` and parses nothing, so the entry point can
// read the options before any module replaces `NODE_OPTIONS` in `process.env`. Node applied the launch value at startup
// and reads no later one.
import process from "node:process";

/** The `NODE_OPTIONS` this process started under, read before the env module loads `.env` over it. */
export function launchNodeOptions(): string | undefined {
  return process.env["NODE_OPTIONS"];
}
