// Ünïcode before the first edit keeps byte offsets honest.
const owner = await root.principalFor(root.ownerId);
const nested = ownFunderOf(await box.root.principalFor(box.root.ownerId));
const optional = await maybe?.principalFor(id);
const commented = await root /* the root */.principalFor(/* the owner */ id);
const done = await root.requestPrincipalFor(id);
const reader = root.principalFor;
const computed = await root["principalFor"](id);
type Resolved = Awaited<ReturnType<ServerTestHarness["principalFor"]>>;
const other = await root.principalForAll(id);
const text = "root.principalFor(id)";
// root.principalFor(id)
const bare = await principalFor(id);
