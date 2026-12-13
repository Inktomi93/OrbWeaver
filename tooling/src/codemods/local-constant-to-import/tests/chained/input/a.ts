import { expect } from "vitest";

const SECOND = 1000;
// A moved constant whose own value reads another moved constant: the reference leaves with the declaration.
const MINUTE = 60 * SECOND;

expect(MINUTE + SECOND).toBe(61_000);
