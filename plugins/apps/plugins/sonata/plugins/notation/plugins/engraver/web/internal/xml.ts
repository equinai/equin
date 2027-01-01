import { XMLParser } from "fast-xml-parser";

/**
 * A small mutable XML tree, for the two documents the engraver rewrites in a
 * worker, where there is no DOM: Verovio's MEI and its SVG. Text and attribute
 * values stay as the file spells them (entities not decoded), so writing a
 * tree back never changes what it did not touch.
 */
export interface XmlNode {
  name: string;
  readonly attrs: Record<string, string>;
  children: (XmlNode | string)[];
  parent: XmlNode | null;
}

const ATTRS = ":@";
const TEXT = "#text";
const CDATA = "#cdata";

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: false,
  cdataPropName: CDATA,
});

type Raw = Record<string, unknown>;

/** Attribute values are written between double quotes, whatever the file used. */
function attrsOf(raw: Raw): Record<string, string> {
  const attrs = { ...(raw[ATTRS] as Record<string, string> | undefined) };
  for (const a in attrs) attrs[a] = attrs[a]!.replaceAll('"', "&quot;");
  return attrs;
}

/** A CDATA section as the plain text it stands for. */
const plainText = (cdata: readonly Raw[]): string =>
  cdata
    .map((c) => String(c[TEXT]))
    .join("")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

function toNode(name: string, raw: Raw, parent: XmlNode | null): XmlNode {
  const node: XmlNode = {
    name,
    attrs: attrsOf(raw),
    children: [],
    parent,
  };
  for (const child of raw[name] as Raw[]) {
    if (TEXT in child) {
      node.children.push(String(child[TEXT]));
      continue;
    }
    if (CDATA in child) {
      node.children.push(plainText(child[CDATA] as Raw[]));
      continue;
    }
    for (const tag in child) {
      if (tag !== ATTRS && !tag.startsWith("?"))
        node.children.push(toNode(tag, child, node));
    }
  }
  return node;
}

/** Parse a document into its root element. */
export function parseXml(xml: string): XmlNode {
  for (const raw of parser.parse(xml) as Raw[]) {
    for (const tag in raw) {
      if (tag !== ATTRS && tag !== TEXT && !tag.startsWith("?"))
        return toNode(tag, raw, null);
    }
  }
  throw new Error("[engraver] an XML document without a root element");
}

function write(node: XmlNode, out: string[]): void {
  out.push("<", node.name);
  for (const a in node.attrs) out.push(" ", a, '="', node.attrs[a]!, '"');
  if (node.children.length === 0) {
    out.push("/>");
    return;
  }
  out.push(">");
  for (const c of node.children) {
    if (typeof c === "string") out.push(c);
    else write(c, out);
  }
  out.push("</", node.name, ">");
}

export function writeXml(node: XmlNode): string {
  const out: string[] = [];
  write(node, out);
  return out.join("");
}

/** The child elements, text left out. */
export function elements(node: XmlNode): XmlNode[] {
  return node.children.filter((c): c is XmlNode => typeof c !== "string");
}

/** Every element under `node` named one of `names`, in document order. */
export function descendants(node: XmlNode, ...names: string[]): XmlNode[] {
  const out: XmlNode[] = [];
  const walk = (n: XmlNode): void => {
    for (const c of n.children) {
      if (typeof c === "string") continue;
      if (names.includes(c.name)) out.push(c);
      walk(c);
    }
  };
  walk(node);
  return out;
}

/** The nearest element named `name` above `node`. */
export function ancestor(node: XmlNode, name: string): XmlNode | null {
  let at = node.parent;
  while (at !== null && at.name !== name) at = at.parent;
  return at;
}

export function textOf(node: XmlNode): string {
  return node.children
    .map((c) => (typeof c === "string" ? c : textOf(c)))
    .join("");
}

export function removeNode(node: XmlNode): void {
  const parent = node.parent;
  if (parent === null) return;
  parent.children = parent.children.filter((c) => c !== node);
  node.parent = null;
}

/** Put `nodes` where `node` is. */
export function replaceNode(node: XmlNode, nodes: readonly XmlNode[]): void {
  const parent = node.parent;
  if (parent === null)
    throw new Error("[engraver] replacing a node that is not in a document");
  parent.children.splice(parent.children.indexOf(node), 1, ...nodes);
  for (const n of nodes) n.parent = parent;
  node.parent = null;
}

/** Put each node where the other one is. */
export function swapNodes(a: XmlNode, b: XmlNode): void {
  const pa = a.parent;
  const pb = b.parent;
  if (pa === null || pb === null)
    throw new Error("[engraver] swapping a node that is not in a document");
  const ia = pa.children.indexOf(a);
  const ib = pb.children.indexOf(b);
  pa.children[ia] = b;
  pb.children[ib] = a;
  a.parent = pb;
  b.parent = pa;
}
