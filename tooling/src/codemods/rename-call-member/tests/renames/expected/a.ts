// Ünïcode before the first edit keeps byte offsets honest.
const owner = await root.requestPrincipalFor(root.ownerId);
const nested = ownFunderOf(await box.root.requestPrincipalFor(box.root.ownerId));
const optional = await maybe?.requestPrincipalFor(id);
const commented = await root /* the root */.requestPrincipalFor(/* the owner */ id);
const done = await root.requestPrincipalFor(id);
const reader = root.principalFor;
const computed = await root["principalFor"](id);
type Resolved = Awaited<ReturnType<ServerTestHarness["principalFor"]>>;
const other = await root.principalForAll(id);
const text = "root.principalFor(id)";
// root.principalFor(id)
const bare = await principalFor(id);
