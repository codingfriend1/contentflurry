// What JSX in a plugin becomes. A plugin runs in a sandbox and never makes HTML: its elements are a
// tree of plain objects, which the site turns into HTML, keeping only what's safe. In the sandbox this
// takes the place of `preact/jsx-runtime`, so a component can also be used in an interactive part.

const isElement = Symbol("element");
type Props = Record<string, unknown>;
interface Element {
  [isElement]: true;
  type: string | ((props: Props) => unknown);
  props: Props;
}

export const jsx = (type: Element["type"], props: Props | null): Element => ({
  [isElement]: true,
  type,
  props: props ?? {},
});
export const jsxs = jsx;
export const Fragment = ({ children }: Props) => children;

/**
 * What an element and the components in it come to. A component may wait for something. `inside` one,
 * only elements and text can show, so data someone else wrote can't pass for an element.
 */
export async function draw(it: unknown, inside = false): Promise<unknown> {
  const node = await it;
  if (Array.isArray(node)) {
    const all: unknown[] = [];
    for (const one of node) all.push(await draw(one, inside));
    return all;
  }
  if (typeof node !== "object" || node === null) return node;
  if (!(isElement in node)) {
    if (!inside) return node;
    throw new Error(
      "JSX can show text, numbers and elements, not an object. Show one of its fields.",
    );
  }
  const { type, props } = node as Element;
  if (typeof type === "function") return draw(await type(props), true);
  const { children, ...attrs } = props;
  const acts = Object.keys(attrs).find((name) => typeof attrs[name] === "function");
  if (acts)
    throw new Error(
      `${acts} on <${type}> can't run: a plugin's page is drawn on the server. Use a form that sends to one of your \`actions\`, or an interactive part.`,
    );
  const drawn = await draw([children].flat(Number.POSITIVE_INFINITY), true);
  return {
    tag: type,
    attrs,
    // `show && <p>…</p>` adds nothing when `show` is false or missing.
    children: (drawn as unknown[]).filter(
      (c) => c !== null && c !== undefined && typeof c !== "boolean",
    ),
  };
}
