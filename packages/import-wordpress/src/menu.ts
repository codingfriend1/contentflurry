import { type ChildNode, type Element, isTag, isText } from "domhandler";
import { parseDocument } from "htmlparser2";

// The WordPress menus API needs a login, so the main menu is read from the public home page
// instead: the header's main <nav>, with nested lists as dropdowns.

export interface MenuItem {
  label: string;
  /** An address on the site (a path) or elsewhere (a full URL). Groups without a link have none. */
  url?: string;
  children?: MenuItem[];
}

const maxItems = 60;

const elements = (nodes: ChildNode[]): Element[] => nodes.filter(isTag);

function find(nodes: ChildNode[], test: (e: Element) => boolean): Element | null {
  for (const e of elements(nodes)) {
    if (test(e)) return e;
    const inner = find(e.children, test);
    if (inner) return inner;
  }
  return null;
}

/** Visible text, skipping hidden helpers and bare numbers (post counts next to a link). */
function label(node: Element): string {
  const parts: string[] = [];
  const walk = (n: ChildNode) => {
    if (isText(n)) parts.push(n.data);
    else if (isTag(n)) {
      if (["svg", "script", "style", "ul", "ol"].includes(n.name)) return;
      if (/screen-reader|sr-only|count/.test(n.attribs.class ?? "")) return;
      n.children.forEach(walk);
    }
  };
  node.children.forEach(walk);
  return parts
    .join("")
    .replace(/&rarr;|→/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function items(list: Element, count: { n: number }): MenuItem[] {
  const out: MenuItem[] = [];
  for (const li of elements(list.children).filter((e) => e.name === "li")) {
    if (count.n >= maxItems) break;
    const link = find(li.children, (e) => e.name === "a" && Boolean(e.attribs.href));
    const summary = find(li.children, (e) => e.name === "summary");
    const sub = find(li.children, (e) => e.name === "ul" || e.name === "ol");
    const children = sub ? items(sub, count) : [];
    // A dropdown's own label is its <summary>, or the link that sits beside the sub-list.
    const head =
      summary ?? (link && (!sub || !find(sub.children, (e) => e === link)) ? link : null);
    const text = head ? label(head) : "";
    if (!text) continue;
    count.n++;
    const item: MenuItem = { label: text };
    if (head?.name === "a" && head.attribs.href) item.url = head.attribs.href;
    if (children.length) item.children = children;
    out.push(item);
  }
  return out;
}

/** The main menu in a page's HTML, or null if there isn't a recognisable one. */
export function parseMainMenu(html: string): MenuItem[] | null {
  const doc = parseDocument(html);
  const navs: Element[] = [];
  const collect = (nodes: ChildNode[]) => {
    for (const e of elements(nodes)) {
      if (e.name === "nav") navs.push(e);
      else collect(e.children);
    }
  };
  collect(doc.children);
  const main =
    navs.find((n) =>
      /main|primary/i.test(
        `${n.attribs["aria-label"] ?? ""} ${n.attribs.id ?? ""} ${n.attribs.class ?? ""}`,
      ),
    ) ?? navs[0];
  if (!main) return null;
  const list = find(main.children, (e) => e.name === "ul" || e.name === "ol");
  if (!list) return null;
  const result = items(list, { n: 0 });
  return result.length ? result : null;
}
