import Stack, { Row, Row as Line } from "./ui/layout";
const named = <Row className="justify-end x" />;
const aliased = <Line className="justify-end" />;
const fallback = <Stack className="justify-end" />;
function Local() {
  const Row = (props: { readonly className?: string }) => props.className;
  return <Row className="justify-end" />;
}
export { named, aliased, fallback, Local };
