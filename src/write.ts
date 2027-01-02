import {
  escapeAttribute,
  findMetadata,
  KNS_NAMESPACE,
  localName,
  parseXml,
  scanElements,
  SVG_NAMESPACE,
  XML_NAMESPACE,
  type ScannedElement,
} from "./scan.js";
import type { ContainerExtras, EdgeTag, ExtraAttribute, Fabric, Pattern, Scheme } from "./types.js";

/** Anything outside the XML 1.0 Char production, including lone surrogates. */
const NOT_XML_CHAR = /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

const NAME_START = "A-Za-z_\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD";
const NCNAME = new RegExp(`^[${NAME_START}][${NAME_START}0-9.\\u00B7\\u0300-\\u036F\\u203F-\\u2040-]*$`);

/** A character the XML would refuse is an error here: escaping cannot make it legal. */
function checkChars(value: string, what: string): string {
  if (NOT_XML_CHAR.test(value)) {
    throw new RangeError(`${what} contains a character that XML 1.0 does not allow.`);
  }
  return value;
}

function number(value: number): string {
  // Beyond this, String() switches to exponent notation, which is not a decimal.
  if (!Number.isFinite(value) || Math.abs(value) >= 1e21) throw new RangeError(`Cannot write ${value} as a pattern value.`);
  return String(Number(value.toFixed(6)));
}

function checkExtra(extra: ExtraAttribute): void {
  const parts = extra.name.split(":");
  if (parts.length > 2 || !parts.every((part) => NCNAME.test(part))) {
    throw new RangeError(`"${extra.name}" is not a valid attribute name.`);
  }
  const prefix = parts.length === 2 ? parts[0] : undefined;
  if (extra.name === "xmlns" || prefix === "xmlns") {
    throw new RangeError(`"${extra.name}" is a namespace declaration; the writer makes its own.`);
  }
  if (extra.namespace === null) {
    if (prefix !== undefined) throw new RangeError(`"${extra.name}" has a prefix but no namespace.`);
    return;
  }
  if (extra.namespace === "" || extra.namespace === "http://www.w3.org/2000/xmlns/") {
    throw new RangeError(`"${extra.name}" has a reserved or empty namespace.`);
  }
  if (prefix === "xml" && extra.namespace !== XML_NAMESPACE) {
    throw new RangeError(`The prefix "xml" is reserved for the XML namespace.`);
  }
}

class Prefixes {
  private readonly byNamespace = new Map<string, string>([[KNS_NAMESPACE, "kns"]]);
  private readonly used = new Set<string>(["kns", "xml", "xmlns"]);

  name(extra: ExtraAttribute): string {
    checkExtra(extra);
    if (extra.namespace === null) return extra.name;
    const local = localName(extra.name);
    if (extra.namespace === XML_NAMESPACE) return `xml:${local}`;
    let prefix = this.byNamespace.get(extra.namespace);
    if (prefix === undefined) {
      const wanted = extra.name.includes(":") ? extra.name.slice(0, extra.name.indexOf(":")) : "ns";
      prefix = wanted;
      for (let n = 1; this.used.has(prefix); n++) prefix = `${wanted}${n}`;
      this.used.add(prefix);
      this.byNamespace.set(extra.namespace, prefix);
    }
    return `${prefix}:${local}`;
  }

  declarations(): string {
    let out = "";
    for (const [namespace, prefix] of this.byNamespace) {
      if (namespace !== KNS_NAMESPACE) out += ` xmlns:${prefix}="${escapeAttribute(checkChars(namespace, "A namespace"))}"`;
    }
    return out;
  }
}

function attributes(pairs: Array<[string, string | number | undefined]>, extra: ExtraAttribute[] | undefined, prefixes: Prefixes): string {
  let out = "";
  for (const [name, value] of pairs) {
    if (value === undefined) continue;
    const text = typeof value === "number" ? number(value) : checkChars(value, `The ${name} attribute`);
    out += ` ${name}="${escapeAttribute(text)}"`;
  }
  for (const item of extra ?? []) {
    out += ` ${prefixes.name(item)}="${escapeAttribute(checkChars(item.value, `The ${item.name} attribute`))}"`;
  }
  return out;
}

/**
 * A foreign string is spliced into the file as it is, so it has to be
 * balanced elements and nothing else. Parsed inside a kns:pattern element, it
 * cannot close the metadata, add a sibling of the pattern or leave stray text.
 */
function checkForeign(value: string): string {
  checkChars(value, "A foreign element");
  let doc;
  try {
    doc = parseXml(`<kns:pattern xmlns:kns="${KNS_NAMESPACE}">${value}</kns:pattern>`);
  } catch (error) {
    throw new RangeError(`A foreign element is not well-formed XML that fits inside the pattern: ${(error as Error).message}`);
  }
  const wrapper = doc.documentElement;
  const onlyRoot = doc.childNodes.length === 1 && wrapper !== null;
  let onlyElements = onlyRoot;
  for (let node = wrapper?.firstChild; node && onlyElements; node = node.nextSibling) {
    if (node.nodeType !== 1) onlyElements = false;
  }
  if (!onlyElements) {
    throw new RangeError("A foreign entry must be element children only, with nothing outside them.");
  }
  return value;
}

function foreignBlock(foreign: string[] | undefined): string {
  return (foreign ?? []).map(checkForeign).join("");
}

function container(tag: string, extras: ContainerExtras | undefined, entries: string[], prefixes: Prefixes): string {
  if (entries.length === 0 && !extras?.extra?.length && !extras?.foreign?.length) return "";
  return `<kns:${tag}${attributes([], extras?.extra, prefixes)}>${entries.join("")}${foreignBlock(extras?.foreign)}</kns:${tag}>`;
}

/** `modelled` is the XML of the children the library models, which come before the foreign ones. */
function entry(tag: string, attrs: string, foreign: string[] | undefined, modelled = ""): string {
  const inner = modelled + foreignBlock(foreign);
  return inner === "" ? `<kns:${tag}${attrs}/>` : `<kns:${tag}${attrs}>${inner}</kns:${tag}>`;
}

function paletteXml(fabric: Fabric, prefixes: Prefixes): string {
  return (fabric.palette ?? [])
    .map((c) => entry("color", attributes([["L", c.L], ["C", c.C], ["h", c.h], ["share", c.share]], c.extra, prefixes), c.foreign))
    .join("");
}

function fabricsXml(fabrics: Fabric[], extras: ContainerExtras | undefined, prefixes: Prefixes): string {
  return container(
    "fabrics",
    extras,
    fabrics.map((f) =>
      entry("fabric", attributes([["id", f.id], ["name", f.name], ["class", f.class], ["print", f.print], ["finish", f.finish], ["L", f.L], ["C", f.C], ["h", f.h]], f.extra, prefixes), f.foreign, paletteXml(f, prefixes)),
    ),
    prefixes,
  );
}

function edgesXml(edges: EdgeTag[], extras: ContainerExtras | undefined, prefixes: Prefixes): string {
  return container(
    "edges",
    extras,
    edges.map((e) => {
      // An unknown tag is read as "distinct"; if the caller has since set a
      // real tag, that change wins over the text the file had.
      const tag = e.rawTag !== undefined && e.tag === "distinct" ? e.rawTag : e.tag;
      return entry("edge", attributes([["a", e.a], ["b", e.b], ["x", e.x], ["y", e.y], ["tag", tag]], e.extra, prefixes), e.foreign);
    }),
    prefixes,
  );
}

function schemeXml(scheme: Scheme, prefixes: Prefixes): string {
  const fills = scheme.fills.map((f) => entry("fill", attributes([["region", f.region], ["fabric", f.fabric]], f.extra, prefixes), f.foreign));
  const inner =
    fabricsXml(scheme.fabrics, scheme.containers?.fabrics, prefixes) +
    container("fills", scheme.containers?.fills, fills, prefixes) +
    edgesXml(scheme.edges, scheme.containers?.edges, prefixes);
  return entry("scheme", attributes([["id", scheme.id], ["name", scheme.name]], scheme.extra, prefixes), scheme.foreign, inner);
}

function serialize(pattern: Pattern): string {
  const prefixes = new Prefixes();
  let body = "";
  if (pattern.board) {
    const b = pattern.board;
    body += entry("board", attributes([["x", b.x], ["y", b.y], ["width", b.width], ["height", b.height]], b.extra, prefixes), b.foreign);
  }
  body += fabricsXml(pattern.fabrics, pattern.containers?.fabrics, prefixes);
  body += container(
    "regions",
    pattern.containers?.regions,
    pattern.regions.map((r) =>
      entry("region", attributes([["id", r.id], ["x", r.x], ["y", r.y], ["fabric", r.fabric], ["label", r.label], ["tuck", r.tuck]], r.extra, prefixes), r.foreign),
    ),
    prefixes,
  );
  body += edgesXml(pattern.edges, pattern.containers?.edges, prefixes);
  body += container("schemes", pattern.containers?.schemes, (pattern.schemes ?? []).map((s) => schemeXml(s, prefixes)), prefixes);
  body += foreignBlock(pattern.foreign);
  const open = `<kns:pattern xmlns:kns="${KNS_NAMESPACE}"`;
  const own = attributes([["version", pattern.version], ["units", pattern.rawUnits ?? pattern.units], ["scheme", pattern.scheme]], pattern.extra, prefixes);
  return `${open}${prefixes.declarations()}${own}>${body}</kns:pattern>`;
}

function expandSelfClosing(text: string, element: ScannedElement, inner: string): string {
  return `${text.slice(0, element.startTagEnd - 2)}>${inner}</${element.name}>${text.slice(element.startTagEnd)}`;
}

/**
 * The scanner and the DOM reader find the pattern independently. If a hostile
 * file made them disagree, the text written could hold a second pattern that
 * a reader would take instead; refuse rather than hand that back.
 */
function checkSinglePattern(result: string): void {
  const doc = parseXml(result);
  const root = doc.documentElement;
  let metadata;
  for (let node = root?.firstChild; node && !metadata; node = node.nextSibling) {
    if (node.nodeType === 1 && node.namespaceURI === SVG_NAMESPACE && node.localName === "metadata") metadata = node;
  }
  let count = 0;
  for (let node = metadata?.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1 && node.namespaceURI === KNS_NAMESPACE && node.localName === "pattern") count++;
  }
  if (count !== 1) {
    throw new Error(`The result would have ${count} kns:pattern elements in its metadata instead of one.`);
  }
}

/**
 * Returns the SVG text with its kns pattern inserted or replaced. Only the
 * pattern element (or, when the file has no metadata, a new metadata element
 * right after the root start tag) changes; every other byte is kept.
 *
 * Throws a RangeError when the pattern holds something that cannot be written
 * as XML: a character XML 1.0 forbids, an attribute name or prefix that is not
 * allowed, or a foreign string that is not a run of balanced elements.
 */
export function writePattern(svgText: string, pattern: Pattern): string {
  parseXml(svgText);
  const elements = scanElements(svgText);
  const root = elements[0];
  if (!root) throw new Error("The text has no root element.");
  const patternXml = serialize(pattern);
  const { metadata, pattern: existing } = findMetadata(elements);

  let result: string;
  if (existing) {
    result = svgText.slice(0, existing.start) + patternXml + svgText.slice(existing.end);
  } else if (metadata) {
    if (metadata.selfClosing) {
      result = expandSelfClosing(svgText, metadata, patternXml);
    } else {
      result = svgText.slice(0, metadata.closeStart) + patternXml + svgText.slice(metadata.closeStart);
    }
  } else {
    const colon = root.name.indexOf(":");
    const name = colon === -1 ? "metadata" : `${root.name.slice(0, colon)}:metadata`;
    const block = `<${name}>${patternXml}</${name}>`;
    if (root.selfClosing) {
      result = expandSelfClosing(svgText, root, block);
    } else {
      result = svgText.slice(0, root.startTagEnd) + block + svgText.slice(root.startTagEnd);
    }
  }
  checkSinglePattern(result);
  return result;
}
