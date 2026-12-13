import Def, { Row, Row as Aliased } from "@orb/ui/row";
import * as ns from "@orb/ui/row";
import { Row as Other } from "@orb/ui/other";

function local(): void {}

Row();
Aliased();
Def();
Other();
local();
void ns;

export function inner(Row: () => void): void {
  Row();
}
