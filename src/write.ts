import { findMetadata, KNS_NAMESPACE, localName, parseXml, scanElements, type ScannedElement } from "./scan.js";
import type { ExtraAttribute, Pattern } from "./types.js";

const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";

function number(value: number): string {
  if (!Number.isFinite(value)) throw new RangeError(`Cannot write ${value} as a pattern value.`);
  return String(Number(value.toFixed(6)));
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\t/g, "&#9;")
    .replace(/\n/g, "&#10;")
    .replace(/\r/g, "&#13;");
}

class Prefixes {
  private readonly byNamespace = new Map<string, string>([[KNS_NAMESPACE, "kns"]]);
  private readonly used = new Set<string>(["kns", "xml", "xmlns"]);

  name(extra: ExtraAttribute): string {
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
      if (namespace !== KNS_NAMESPACE) out += ` xmlns:${prefix}="${escapeAttribute(namespace)}"`;
    }
    return out;
  }
}

function attributes(pairs: Array<[string, string | number | undefined]>, extra: ExtraAttribute[] | undefined, prefixes: Prefixes): string {
  let out = "";
  for (const [name, value] of pairs) {
    if (value === undefined) continue;
    out += ` ${name}="${escapeAttribute(typeof value === "number" ? number(value) : value)}"`;
  }
  for (const item of extra ?? []) {
    out += ` ${prefixes.name(item)}="${escapeAttribute(item.value)}"`;
  }
  return out;
}

function serialize(pattern: Pattern): string {
  const prefixes = new Prefixes();
  let body = "";
  if (pattern.board) {
    const b = pattern.board;
    body += `<kns:board${attributes([["x", b.x], ["y", b.y], ["width", b.width], ["height", b.height]], b.extra, prefixes)}/>`;
  }
  if (pattern.fabrics.length > 0) {
    body += "<kns:fabrics>";
    for (const f of pattern.fabrics) {
      body += `<kns:fabric${attributes([["id", f.id], ["name", f.name], ["class", f.class], ["L", f.L], ["a", f.a], ["b", f.b]], f.extra, prefixes)}/>`;
    }
    body += "</kns:fabrics>";
  }
  if (pattern.regions.length > 0) {
    body += "<kns:regions>";
    for (const r of pattern.regions) {
      body += `<kns:region${attributes([["id", r.id], ["x", r.x], ["y", r.y], ["fabric", r.fabric], ["label", r.label], ["tuck", r.tuck]], r.extra, prefixes)}/>`;
    }
    body += "</kns:regions>";
  }
  if (pattern.edges.length > 0) {
    body += "<kns:edges>";
    for (const e of pattern.edges) {
      body += `<kns:edge${attributes([["a", e.a], ["b", e.b], ["x", e.x], ["y", e.y], ["tag", e.tag]], e.extra, prefixes)}/>`;
    }
    body += "</kns:edges>";
  }
  body += pattern.foreign.join("");
  const open = `<kns:pattern xmlns:kns="${KNS_NAMESPACE}"`;
  const own = attributes([["version", pattern.version], ["units", pattern.units]], pattern.extra, prefixes);
  return `${open}${prefixes.declarations()}${own}>${body}</kns:pattern>`;
}

function expandSelfClosing(text: string, element: ScannedElement, inner: string): string {
  return `${text.slice(0, element.startTagEnd - 2)}>${inner}</${element.name}>${text.slice(element.startTagEnd)}`;
}

/**
 * Returns the SVG text with its kns pattern inserted or replaced. Only the
 * pattern element (or, when the file has no metadata, a new metadata element
 * right after the root start tag) changes; every other byte is kept.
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
  parseXml(result);
  return result;
}
