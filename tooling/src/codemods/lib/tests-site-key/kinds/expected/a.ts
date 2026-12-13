import { target } from "./home.ts";
export { target as again };

export function outer(): void {
  target();
  target();
  const value = target;
  new target();
  ns.target();
  const send = () => target();
  const holder = { run: () => target(), target };
  class Box {
    method(): void {
      target();
    }
  }
  let typed: target;
}

const named = function* gen() {
  target();
};

type target = "target";

interface Home {
  target: string;
}
