// Ünïcödé before the first edit, so offsets are bytes.
import { dropImported } from "./gone.ts";
import { keptImport, dropSecond, alsoKept } from "./kept.ts";
import Def, { dropBeside } from "./beside.ts";

/** The one declarator of its statement. */
const dropSole = 1;

export const dropExported = 2;

const kept = 1,
  dropMiddle = 2,
  alsoKept2 = 3;

export { dropExport };
export { keptExport, dropListed };

call(dropFirst, b, c);
call(a, dropMid, c);
call(a, b, dropLast);
call(dropOnly);

const row = {
  keep: 1,
  // The member below documents itself.
  dropOwnLine: 2,
  dropNeighbour: 3, // about the neighbour
  last: 4,
  dropTrailing: 5,
};

const inline = { a: 1, dropInline: 2, b: 3 };
const tail = { a: 1, dropTail };
const tailRun = { keep: 1, dropA: 2, dropB: 3 };
call(dropX, dropY);

enum Mode {
  Keep,
  dropMember,
  dropAssigned = 2,
}

const keptBefore = 1; // the note trails keptBefore
const dropAfterNote = 2;

const noted = {
  keepNoted: 1, // the note trails keepNoted
  dropAfterTrail: 2,
};
