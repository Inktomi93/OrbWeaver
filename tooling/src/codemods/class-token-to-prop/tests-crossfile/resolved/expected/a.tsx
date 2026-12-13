import Stack, { Row, Row as Line } from "./ui/layout";
const named = <Row className="x" justify="end" />;
const aliased = <Line justify="end" />;
const fallback = <Stack justify="end" />;
function Local() {
  const Row = (props: { readonly className?: string }) => props.className;
  return <Row className="justify-end" />;
}
export { named, aliased, fallback, Local };
