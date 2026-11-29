// The boot guard's reading of the effective Node options: NODE_OPTIONS first, split by Node's rules, then execArgv,
// the last mention of a flag winning. Each expected value is what Node v26.11.1 did with the same launch when sent
// SIGUSR1, observed once per row; Node refuses to start at all on the longer name, so no process runs with the flag
// there. `tests/server/entry/inspector-signal.int.test.ts` boots the real entry for the rows the ruling names.
// @subject packages/server/src/entry/node-flags.ts
import { missingServerNodeFlags } from "@orb/server/entry/node-flags";
import { expect, test } from "@orb/testkit/node";

const FLAG = "--disable-sigusr1";

interface Launch {
  readonly execArgv: readonly string[];
  readonly nodeOptions: string | undefined;
  /** Whether Node ran with the flag on. */
  readonly on: boolean;
}

const LAUNCHES: Readonly<Record<string, Launch>> = {
  "neither source": { execArgv: [], nodeOptions: undefined, on: false },
  "an empty NODE_OPTIONS": { execArgv: [], nodeOptions: "", on: false },
  "execArgv only": { execArgv: [FLAG], nodeOptions: undefined, on: true },
  "NODE_OPTIONS only": { execArgv: [], nodeOptions: FLAG, on: true },
  "NODE_OPTIONS among other options": { execArgv: [], nodeOptions: `--trace-warnings ${FLAG}  --inspect-port=0`, on: true },
  "a quoted NODE_OPTIONS token": { execArgv: [], nodeOptions: `"${FLAG}"`, on: true },
  "the =value form, whatever the value": { execArgv: [`${FLAG}=false`], nodeOptions: undefined, on: true },
  "underscores in the name": { execArgv: ["--disable_sigusr1"], nodeOptions: undefined, on: true },
  "the negation after the flag": { execArgv: [FLAG, "--no-disable-sigusr1"], nodeOptions: undefined, on: false },
  "the flag after the negation": { execArgv: ["--no-disable-sigusr1", FLAG], nodeOptions: undefined, on: true },
  "NODE_OPTIONS flag, execArgv negation": { execArgv: ["--no-disable-sigusr1"], nodeOptions: FLAG, on: false },
  "NODE_OPTIONS negation, execArgv flag": { execArgv: [FLAG], nodeOptions: "--no-disable-sigusr1", on: true },
  "inside another option's quoted value": { execArgv: [], nodeOptions: `--title "x ${FLAG}"`, on: false },
  "inside another option's =value": { execArgv: [`--title=${FLAG}`], nodeOptions: undefined, on: false },
  "a backslash-escaped quote inside a quoted value": { execArgv: [], nodeOptions: `--title "a\\" ${FLAG}"`, on: false },
  "a longer name with the flag as its prefix": { execArgv: [], nodeOptions: `${FLAG}0`, on: false },
};

test.for(Object.entries(LAUNCHES))("the guard reads %s", ([, launch]) => {
  expect(missingServerNodeFlags(launch.execArgv, launch.nodeOptions)).toEqual(launch.on ? [] : [FLAG]);
});
