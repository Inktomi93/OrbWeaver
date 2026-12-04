// @subject packages/kit/src/tokens/index.ts
// The input room has one rule: the window less the reply reserve, bounded by the model's stated input cap. The cap
// is not reduced by the reserve again — a vendor that states the pair has already excluded the reply — and it binds
// exactly when the preset's reply is smaller than the model's own output cap, where the window alone would overfill.
import { countMechanismOf, windowInputRoom } from "@orb/kit/tokens";
import { expect, test } from "@orb/testkit/node";

const WINDOW = 1_050_000;
const INPUT = 922_000;
const MODEL_OUTPUT = 128_000;
const ROOM = 913_808;

test("a stated input cap bounds the room, and the reserve is not taken out of it twice", () => {
  // A reply as large as the model's own cap leaves the stated input as the window's own room.
  expect(windowInputRoom(WINDOW, MODEL_OUTPUT)).toBe(ROOM);
  // A smaller reply would let the window alone pack more than the model accepts; the cap trims it.
  expect(windowInputRoom(WINDOW, 64_000)).toBe(977_808);
  expect(windowInputRoom(WINDOW, 64_000, INPUT)).toBe(ROOM);
  // The old row carried the 922,000-input figure as its window; the fit held the reply out of it a second time.
  expect(windowInputRoom(INPUT, MODEL_OUTPUT)).toBe(785_808);
});

test("a count names the mechanism the route can offer: its tokenize endpoint or the advisory floor", () => {
  // A route that answers a tokenize endpoint can MEASURE its share; one that states none is the QuadChars floor. The
  // mechanism rides the count so a guessed length never reads as a measured one.
  expect(countMechanismOf("vllm")).toBe("endpoint");
  expect(countMechanismOf("llama-cpp")).toBe("endpoint");
  expect(countMechanismOf(undefined)).toBe("quad-chars");
});
