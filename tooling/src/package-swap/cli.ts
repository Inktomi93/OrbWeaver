// package-swap: argv and dispatch only; the surface is ./index.ts.
import process from "node:process";
import { runTool } from "../floor/cli/run-tool.ts";
import { runPackageSwap } from "./index.ts";

await runTool(() => runPackageSwap(process.argv.slice(2)));
