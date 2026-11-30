// The bash child's answer to an interpreter the workbench does not have: the shell's not-found exit, and a line that
// names the JavaScript runtimes it does have.
import type { Command } from "just-bash";
import { defineCommand } from "just-bash";
import { ABSENT_INTERPRETERS, HOST_COMMAND_NAMES } from "./commands.ts";

const COMMAND_NOT_FOUND_EXIT = 127;

const RUNTIMES = HOST_COMMAND_NAMES.js.map((name) => `\`${name}\``).join(" or ");

/** One command per absent interpreter, each refusing with the runtimes to use instead. */
export function absentInterpreterCommands(): Command[] {
  return ABSENT_INTERPRETERS.map((name) =>
    defineCommand(name, () =>
      Promise.resolve({ stdout: "", stderr: `${name}: not available here; run JavaScript with ${RUNTIMES} instead\n`, exitCode: COMMAND_NOT_FOUND_EXIT }),
    ),
  );
}
