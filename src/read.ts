import type { Element } from "@xmldom/xmldom";
import { findMetadata, KNS_NAMESPACE, parseXml, prefixOf, SVG_NAMESPACE, scanElements, type ScannedElement } from "./scan.js";
import { EDGE_TAGS } from "./types.js";
import type {
  Board,
  EdgeTag,
  EdgeTagValue,
  ExtraAttribute,
  Fabric,
  Pattern,
  ReadResult,
  Region,
  Warning,
} from "./types.js";

/** The newest format version this library understands. */
const SUPPORTED_VERSION = 1;

function isEdgeTag(value: string): value is EdgeTagValue {
  return (EDGE_TAGS as readonly string[]).includes(value);
}

function childElements(parent: Element, name: string): Element[] {
  const found: Element[] = [];
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1 && node.namespaceURI === KNS_NAMESPACE && node.localName === name) {
      found.push(node as Element);
    }
  }
  return found;
}

function extraAttributes(element: Element, known: readonly string[]): ExtraAttribute[] | undefined {
  const extra: ExtraAttribute[] = [];
  for (let i = 0; i < element.attributes.length; i++) {
    const attr = element.attributes.item(i)!;
    if (attr.name === "xmlns" || attr.name.startsWith("xmlns:")) continue;
    if (!attr.namespaceURI && known.includes(attr.name)) continue;
    extra.push({ name: attr.name, namespace: attr.namespaceURI || null, value: attr.value });
  }
  return extra.length > 0 ? extra : undefined;
}

/**
 * Raw text of a foreign child element. Namespace declarations that sat on
 * ancestors and that the element's own name or attributes use are copied onto
 * it, so it still resolves once moved into another file.
 */
function foreignText(text: string, element: ScannedElement): string {
  const prefixes = new Set<string>();
  prefixes.add(prefixOf(element.name));
  for (const attr of element.attributes) {
    const c = attr.name.indexOf(":");
    if (c > 0 && !attr.name.startsWith("xmlns:") && !attr.name.startsWith("xml:")) prefixes.add(attr.name.slice(0, c));
  }
  let declarations = "";
  for (const prefix of prefixes) {
    const declared = element.attributes.some((a) => a.name === (prefix === "" ? "xmlns" : `xmlns:${prefix}`));
    const uri = element.scope.get(prefix);
    if (!declared && uri !== undefined) {
      declarations += ` ${prefix === "" ? "xmlns" : `xmlns:${prefix}`}="${uri}"`;
    }
  }
  const raw = text.slice(element.start, element.end);
  const insertAt = 1 + element.name.length;
  return raw.slice(0, insertAt) + declarations + raw.slice(insertAt);
}

class Reader {
  readonly warnings: Warning[] = [];

  warn(code: Warning["code"], message: string, id?: string): void {
    this.warnings.push(id === undefined ? { code, message } : { code, message, id });
  }

  number(element: Element, name: string, where: string, id?: string): number | undefined {
    const raw = element.getAttribute(name);
    if (raw === null || element.getAttributeNode(name)?.namespaceURI) return undefined;
    const value = raw.trim() === "" ? Number.NaN : Number(raw);
    if (!Number.isFinite(value)) {
      this.warn("invalid-value", `${where} has a non-numeric ${name}: "${raw}".`, id);
      return undefined;
    }
    return value;
  }

  string(element: Element, name: string): string | undefined {
    const attr = element.getAttributeNode(name);
    return attr && !attr.namespaceURI ? attr.value : undefined;
  }
}

/**
 * Reads the kns pattern metadata from SVG text. Bad metadata produces
 * warnings, never an exception; only text that is not well-formed XML throws.
 */
export function readPattern(svgText: string): ReadResult {
  const doc = parseXml(svgText);
  const root = doc.documentElement;
  let patternElement: Element | undefined;
  if (root) {
    for (let node = root.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 1 && node.namespaceURI === SVG_NAMESPACE && node.localName === "metadata") {
        patternElement = childElements(node as Element, "pattern")[0];
        break;
      }
    }
  }
  if (!patternElement) return { pattern: null, warnings: [] };

  const r = new Reader();
  const el = patternElement;

  const versionRaw = r.string(el, "version");
  let version = Number(versionRaw);
  if (versionRaw === undefined || !Number.isInteger(version) || version < 1) {
    r.warn("invalid-value", `The pattern's version is missing or not a positive whole number: "${versionRaw ?? ""}".`);
    version = SUPPORTED_VERSION;
  }
  if (version > SUPPORTED_VERSION) {
    r.warn("newer-version", `The file is version ${version}; this reader supports version ${SUPPORTED_VERSION}.`);
  }
  const units = r.string(el, "units");
  if (units !== "mm") {
    r.warn("invalid-value", `The pattern's units must be "mm", not "${units ?? ""}".`);
  }

  const pattern: Pattern = { version, units: "mm", fabrics: [], regions: [], edges: [], foreign: [] };
  const extra = extraAttributes(el, ["version", "units"]);
  if (extra) pattern.extra = extra;

  const boardElement = childElements(el, "board")[0];
  if (boardElement) {
    const x = r.number(boardElement, "x", "The board");
    const y = r.number(boardElement, "y", "The board");
    const width = r.number(boardElement, "width", "The board");
    const height = r.number(boardElement, "height", "The board");
    if (x === undefined || y === undefined || width === undefined || height === undefined) {
      r.warn("missing-required", "The board is missing x, y, width or height, so it was dropped.");
    } else {
      const board: Board = { x, y, width, height };
      const boardExtra = extraAttributes(boardElement, ["x", "y", "width", "height"]);
      if (boardExtra) board.extra = boardExtra;
      pattern.board = board;
    }
  }

  const fabricIds = new Set<string>();
  for (const container of childElements(el, "fabrics")) {
    for (const f of childElements(container, "fabric")) {
      const id = r.string(f, "id");
      if (id === undefined) {
        r.warn("missing-required", "A fabric has no id, so it was dropped.");
        continue;
      }
      if (fabricIds.has(id)) r.warn("duplicate-id", `More than one fabric has the id "${id}".`, id);
      fabricIds.add(id);
      const fabric: Fabric = { id };
      const name = r.string(f, "name");
      if (name !== undefined) fabric.name = name;
      const cls = r.string(f, "class");
      if (cls !== undefined) fabric.class = cls;
      for (const channel of ["L", "a", "b"] as const) {
        const value = r.number(f, channel, `Fabric "${id}"`, id);
        if (value !== undefined) fabric[channel] = value;
      }
      const fabricExtra = extraAttributes(f, ["id", "name", "class", "L", "a", "b"]);
      if (fabricExtra) fabric.extra = fabricExtra;
      pattern.fabrics.push(fabric);
    }
  }

  const regionIds = new Set<string>();
  for (const container of childElements(el, "regions")) {
    for (const re of childElements(container, "region")) {
      const id = r.string(re, "id");
      if (id === undefined) {
        r.warn("missing-required", "A region has no id, so it was dropped.");
        continue;
      }
      const x = r.number(re, "x", `Region "${id}"`, id);
      const y = r.number(re, "y", `Region "${id}"`, id);
      if (x === undefined || y === undefined) {
        r.warn("missing-required", `Region "${id}" has no usable anchor (x and y), so it was dropped.`, id);
        continue;
      }
      if (regionIds.has(id)) r.warn("duplicate-id", `More than one region has the id "${id}".`, id);
      regionIds.add(id);
      const region: Region = { id, x, y };
      const fabric = r.string(re, "fabric");
      if (fabric !== undefined) {
        region.fabric = fabric;
        if (!fabricIds.has(fabric)) {
          r.warn("unknown-fabric", `Region "${id}" uses the fabric "${fabric}", which is not defined.`, id);
        }
      }
      const label = r.string(re, "label");
      if (label !== undefined) region.label = label;
      const tuck = r.number(re, "tuck", `Region "${id}"`, id);
      if (tuck !== undefined) region.tuck = tuck;
      const regionExtra = extraAttributes(re, ["id", "x", "y", "fabric", "label", "tuck"]);
      if (regionExtra) region.extra = regionExtra;
      pattern.regions.push(region);
    }
  }

  for (const container of childElements(el, "edges")) {
    for (const ed of childElements(container, "edge")) {
      const a = r.string(ed, "a");
      const b = r.string(ed, "b");
      const x = r.number(ed, "x", "An edge");
      const y = r.number(ed, "y", "An edge");
      if (a === undefined || b === undefined || x === undefined || y === undefined) {
        r.warn("missing-required", "An edge is missing a, b, x or y, so it was dropped.");
        continue;
      }
      const rawTag = r.string(ed, "tag");
      let tag: EdgeTagValue = "distinct";
      if (rawTag !== undefined) {
        if (isEdgeTag(rawTag)) tag = rawTag;
        else r.warn("invalid-value", `The edge between "${a}" and "${b}" has an unknown tag "${rawTag}"; it is treated as distinct.`);
      }
      const edge: EdgeTag = { a, b, x, y, tag };
      const edgeExtra = extraAttributes(ed, ["a", "b", "x", "y", "tag"]);
      if (edgeExtra) edge.extra = edgeExtra;
      pattern.edges.push(edge);
    }
  }

  const elements = scanElements(svgText);
  const found = findMetadata(elements).pattern;
  if (found) {
    const patternIndex = elements.indexOf(found);
    for (const child of elements) {
      if (child.parent === patternIndex && child.namespace !== KNS_NAMESPACE) {
        pattern.foreign.push(foreignText(svgText, child));
      }
    }
  }

  return { pattern, warnings: r.warnings };
}
