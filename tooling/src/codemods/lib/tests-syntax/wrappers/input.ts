probe(((value as Row)!) satisfies Base, plain, (/* note */ inner));

const reads = [node.type, node["type"], node[key], node?.callee.name, (node as Thing).kind, node[`kind`], node.#hidden];
const keyed = { plain: 1, "quoted-key": 2, 3: 3, ["computed"]: 4, [dynamic]: 5, "esc\"aped": 6, [`tpl${x}`]: 7 };
