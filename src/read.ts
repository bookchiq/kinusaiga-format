import type { Element } from "@xmldom/xmldom";
import {
  escapeAttribute,
  KNS_NAMESPACE,
  localName,
  parseXml,
  prefixOf,
  resolvePrefix,
  SVG_NAMESPACE,
  scanElements,
  type ScannedElement,
} from "./scan.js";
import { EDGE_TAGS } from "./types.js";
import type {
  Board,
  ContainerExtras,
  EdgeTag,
  EdgeTagValue,
  ExtraAttribute,
  Fabric,
  PaletteColor,
  Pattern,
  ReadResult,
  Region,
  Scheme,
  SchemeFill,
  Warning,
} from "./types.js";

/** The newest format version this library understands. */
const SUPPORTED_VERSION = 1;

/** The lexical form of xs:decimal. `Number()` alone also accepts "0x10", "1e3", "Infinity" and the like. */
const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

function isEdgeTag(value: string): value is EdgeTagValue {
  return (EDGE_TAGS as readonly string[]).includes(value);
}

/** Parses an xs:decimal, ignoring XML whitespace around it. Undefined when it isn't one. */
function parseDecimal(raw: string): number | undefined {
  const trimmed = raw.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
  if (!DECIMAL.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

/** A DOM element paired with the same element in the scan, so unmodelled XML can be copied as raw text. */
interface Node {
  el: Element;
  index: number;
}

class Tree {
  private readonly children: number[][];

  constructor(
    private readonly text: string,
    private readonly elements: ScannedElement[],
  ) {
    this.children = elements.map(() => []);
    elements.forEach((e, i) => {
      if (e.parent >= 0) this.children[e.parent]!.push(i);
    });
  }

  /** The element children of a node, paired with their scan entries. */
  kids(node: Node): Node[] {
    const scanned = this.children[node.index]!;
    const out: Node[] = [];
    for (let c = node.el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== 1) continue;
      const index = scanned[out.length];
      if (index === undefined) throw new Error("The XML parser and the scanner disagree about the file's structure.");
      out.push({ el: c as Element, index });
    }
    if (out.length !== scanned.length) throw new Error("The XML parser and the scanner disagree about the file's structure.");
    return out;
  }

  /**
   * Raw text of an element the library does not model. Namespace declarations
   * that sit on ancestors and that anything inside the element uses are
   * declared on the element itself, so the text still resolves once moved
   * into another file.
   */
  foreignText(node: Node): string {
    const outer = this.elements[node.index]!;
    const needed = new Map<string, string | null>();
    for (let i = node.index; i < this.elements.length && this.elements[i]!.start < outer.end; i++) {
      const element = this.elements[i]!;
      const prefixes = new Set<string>([prefixOf(element.name)]);
      for (const attr of element.attributes) {
        const colon = attr.name.indexOf(":");
        if (colon <= 0) continue;
        const prefix = attr.name.slice(0, colon);
        if (prefix !== "xmlns" && prefix !== "xml") prefixes.add(prefix);
      }
      for (const prefix of prefixes) {
        if (needed.has(prefix)) continue;
        const resolved = resolvePrefix(this.elements, i, prefix);
        // A declaration on the outermost element or inside it travels with the text.
        if (resolved && resolved.declaredAt < node.index) needed.set(prefix, resolved.uri);
      }
    }
    let declarations = "";
    for (const [prefix, uri] of needed) {
      declarations += ` ${prefix === "" ? "xmlns" : `xmlns:${prefix}`}="${escapeAttribute(uri ?? "")}"`;
    }
    const raw = this.text.slice(outer.start, outer.end);
    const insertAt = 1 + outer.name.length;
    return raw.slice(0, insertAt) + declarations + raw.slice(insertAt);
  }
}

function isKns(node: Node, name: string): boolean {
  return node.el.namespaceURI === KNS_NAMESPACE && node.el.localName === name;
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

class Reader {
  readonly warnings: Warning[] = [];

  constructor(readonly tree: Tree) {}

  warn(code: Warning["code"], message: string, id?: string): void {
    this.warnings.push(id === undefined ? { code, message } : { code, message, id });
  }

  number(element: Element, name: string, where: string, id?: string): number | undefined {
    const raw = element.getAttribute(name);
    if (raw === null || element.getAttributeNode(name)?.namespaceURI) return undefined;
    const value = parseDecimal(raw);
    if (value === undefined) {
      this.warn("invalid-value", `${where} has a non-numeric ${name}: "${raw}".`, id);
      return undefined;
    }
    return value;
  }

  string(element: Element, name: string): string | undefined {
    const attr = element.getAttributeNode(name);
    return attr && !attr.namespaceURI ? attr.value : undefined;
  }

  /** The unmodelled child elements of a node: all of them, or all but the named kns child. */
  foreignKids(node: Node, modelled?: string): string[] | undefined {
    const out: string[] = [];
    for (const kid of this.tree.kids(node)) {
      if (modelled !== undefined && isKns(kid, modelled)) continue;
      out.push(this.tree.foreignText(kid));
    }
    return out.length > 0 ? out : undefined;
  }

  /**
   * Gathers what the containers of one kind carry beyond their entries. When
   * a file repeats a container, an attribute that an earlier one already has
   * is kept once, first value wins.
   */
  container(nodes: Node[], entry: string): ContainerExtras | undefined {
    const extra: ExtraAttribute[] = [];
    const seen = new Set<string>();
    const foreign: string[] = [];
    for (const node of nodes) {
      for (const attr of extraAttributes(node.el, []) ?? []) {
        const key = `${attr.namespace ?? ""}\u0000${localName(attr.name)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        extra.push(attr);
      }
      foreign.push(...(this.foreignKids(node, entry) ?? []));
    }
    if (extra.length === 0 && foreign.length === 0) return undefined;
    const out: ContainerExtras = {};
    if (extra.length > 0) out.extra = extra;
    if (foreign.length > 0) out.foreign = foreign;
    return out;
  }
}

// OKLCH ranges, as in section 5.2 of the specification.
const COLOUR_RANGE = {
  L: (v: number) => v >= 0 && v <= 1,
  C: (v: number) => v >= 0,
  h: (v: number) => v >= 0 && v < 360,
} as const;
const COLOUR_RANGE_TEXT = { L: "0 to 1", C: "0 or more", h: "0 up to 360" } as const;

/** Reads one `color` of a fabric's palette (section 5.5). A bad one gets one warning and is dropped. */
function readPaletteColor(r: Reader, node: Node, fabricId: string): PaletteColor | undefined {
  const where = `A palette colour of fabric "${fabricId}"`;
  const value = (name: string): number | undefined => {
    const raw = r.string(node.el, name);
    return raw === undefined ? undefined : (parseDecimal(raw) ?? NaN);
  };
  const L = value("L");
  const C = value("C");
  const h = value("h");
  const share = value("share");
  if (L === undefined || C === undefined || share === undefined || (h === undefined && C > 0)) {
    r.warn("missing-required", `${where} is missing L, C, share, or the h that a C above 0 needs, so it was dropped.`, fabricId);
    return undefined;
  }
  // NaN, for text that isn't a number, is outside every range.
  const valid = COLOUR_RANGE.L(L) && COLOUR_RANGE.C(C) && (h === undefined || COLOUR_RANGE.h(h)) && share > 0 && share <= 1;
  if (!valid) {
    r.warn("invalid-value", `${where} has a value that is not a number or is outside its range, so it was dropped.`, fabricId);
    return undefined;
  }
  const color: PaletteColor = { L, C, share };
  if (h !== undefined) color.h = h;
  const extra = extraAttributes(node.el, ["L", "C", "h", "share"]);
  if (extra) color.extra = extra;
  const foreign = r.foreignKids(node);
  if (foreign) color.foreign = foreign;
  return color;
}

/** Reads the fabrics in a pattern's or a scheme's `fabrics` containers. */
function readFabrics(r: Reader, containers: Node[]): { fabrics: Fabric[]; fabricIds: Set<string> } {
  const fabrics: Fabric[] = [];
  const fabricIds = new Set<string>();
  for (const container of containers) {
    for (const fabricNode of r.tree.kids(container).filter((k) => isKns(k, "fabric"))) {
      const f = fabricNode.el;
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
      for (const key of ["class", "print", "finish"] as const) {
        const value = r.string(f, key);
        if (value !== undefined) fabric[key] = value;
      }
      // A fabric with a or b but neither C nor h is in the older CIELAB form (section 5.2),
      // so its L is not an OKLCH lightness. a and b are still kept below as extra attributes.
      const hasLab = r.string(f, "a") !== undefined || r.string(f, "b") !== undefined;
      const hasLch = r.string(f, "C") !== undefined || r.string(f, "h") !== undefined;
      if (hasLab && !hasLch) {
        r.warn("invalid-value", `Fabric "${id}" gives its colour in the older CIELAB form (L, a, b), so the colour was ignored.`, id);
      } else {
        for (const channel of ["L", "C", "h"] as const) {
          const value = r.number(f, channel, `Fabric "${id}"`, id);
          if (value === undefined) continue;
          if (!COLOUR_RANGE[channel](value)) {
            r.warn("invalid-value", `Fabric "${id}" has ${channel} outside its range (${COLOUR_RANGE_TEXT[channel]}): "${f.getAttribute(channel)}".`, id);
            continue;
          }
          fabric[channel] = value;
        }
      }
      const fabricExtra = extraAttributes(f, ["id", "name", "class", "print", "finish", "L", "C", "h"]);
      if (fabricExtra) fabric.extra = fabricExtra;
      const palette = r.tree
        .kids(fabricNode)
        .filter((k) => isKns(k, "color"))
        .flatMap((k) => readPaletteColor(r, k, id) ?? []);
      if (palette.length > 0) fabric.palette = palette;
      const fabricForeign = r.foreignKids(fabricNode, "color");
      if (fabricForeign) fabric.foreign = fabricForeign;
      fabrics.push(fabric);
    }
  }
  return { fabrics, fabricIds };
}

/** Reads the edges in a pattern's or a scheme's `edges` containers. */
function readEdges(r: Reader, containers: Node[]): EdgeTag[] {
  const edges: EdgeTag[] = [];
  for (const container of containers) {
    for (const edgeNode of r.tree.kids(container).filter((k) => isKns(k, "edge"))) {
      const ed = edgeNode.el;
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
      let unknownTag: string | undefined;
      if (rawTag !== undefined) {
        if (isEdgeTag(rawTag)) {
          tag = rawTag;
        } else {
          unknownTag = rawTag;
          r.warn("invalid-value", `The edge between "${a}" and "${b}" has an unknown tag "${rawTag}"; it is treated as distinct.`);
        }
      }
      const edge: EdgeTag = { a, b, x, y, tag };
      if (unknownTag !== undefined) edge.rawTag = unknownTag;
      const edgeExtra = extraAttributes(ed, ["a", "b", "x", "y", "tag"]);
      if (edgeExtra) edge.extra = edgeExtra;
      const edgeForeign = r.foreignKids(edgeNode);
      if (edgeForeign) edge.foreign = edgeForeign;
      edges.push(edge);
    }
  }
  return edges;
}

/** Reads one `scheme` (section 5.6). */
function readScheme(r: Reader, node: Node, regionIds: ReadonlySet<string>): Scheme | undefined {
  const id = r.string(node.el, "id");
  if (id === undefined) {
    r.warn("missing-required", "A scheme has no id, so it was dropped.");
    return undefined;
  }
  const fabricsNodes: Node[] = [];
  const fillsNodes: Node[] = [];
  const edgesNodes: Node[] = [];
  const foreign: string[] = [];
  for (const kid of r.tree.kids(node)) {
    if (isKns(kid, "fabrics")) fabricsNodes.push(kid);
    else if (isKns(kid, "fills")) fillsNodes.push(kid);
    else if (isKns(kid, "edges")) edgesNodes.push(kid);
    else foreign.push(r.tree.foreignText(kid));
  }

  const { fabrics, fabricIds } = readFabrics(r, fabricsNodes);
  const fills: SchemeFill[] = [];
  const filled = new Set<string>();
  for (const fillNode of fillsNodes.flatMap((container) => r.tree.kids(container)).filter((k) => isKns(k, "fill"))) {
    const region = r.string(fillNode.el, "region");
    const fabric = r.string(fillNode.el, "fabric");
    if (region === undefined || fabric === undefined) {
      r.warn("missing-required", `A fill in the scheme "${id}" is missing its region or fabric, so it was dropped.`, id);
      continue;
    }
    if (filled.has(region)) r.warn("duplicate-id", `The scheme "${id}" fills the region "${region}" more than once.`, region);
    filled.add(region);
    if (!regionIds.has(region)) r.warn("unknown-region", `The scheme "${id}" fills the region "${region}", which is not defined.`, region);
    if (!fabricIds.has(fabric)) r.warn("unknown-fabric", `The scheme "${id}" uses the fabric "${fabric}", which it does not define.`, region);
    const fill: SchemeFill = { region, fabric };
    const fillExtra = extraAttributes(fillNode.el, ["region", "fabric"]);
    if (fillExtra) fill.extra = fillExtra;
    const fillForeign = r.foreignKids(fillNode);
    if (fillForeign) fill.foreign = fillForeign;
    fills.push(fill);
  }

  const scheme: Scheme = { id, fabrics, fills, edges: readEdges(r, edgesNodes) };
  const name = r.string(node.el, "name");
  if (name !== undefined) scheme.name = name;
  const containers: NonNullable<Scheme["containers"]> = {};
  const fabricsExtras = r.container(fabricsNodes, "fabric");
  if (fabricsExtras) containers.fabrics = fabricsExtras;
  const fillsExtras = r.container(fillsNodes, "fill");
  if (fillsExtras) containers.fills = fillsExtras;
  const edgesExtras = r.container(edgesNodes, "edge");
  if (edgesExtras) containers.edges = edgesExtras;
  if (Object.keys(containers).length > 0) scheme.containers = containers;
  const extra = extraAttributes(node.el, ["id", "name"]);
  if (extra) scheme.extra = extra;
  if (foreign.length > 0) scheme.foreign = foreign;
  return scheme;
}

/**
 * Reads the kns pattern metadata from SVG text. Bad metadata produces
 * warnings, never an exception; only text that is not well-formed XML throws.
 */
export function readPattern(svgText: string): ReadResult {
  const doc = parseXml(svgText);
  const root = doc.documentElement;
  if (!root) return { pattern: null, warnings: [] };

  const tree = new Tree(svgText, scanElements(svgText));
  let patternNode: Node | undefined;
  for (const child of tree.kids({ el: root, index: 0 })) {
    if (child.el.namespaceURI === SVG_NAMESPACE && child.el.localName === "metadata") {
      patternNode = tree.kids(child).find((k) => isKns(k, "pattern"));
      break;
    }
  }
  if (!patternNode) return { pattern: null, warnings: [] };

  const r = new Reader(tree);
  const el = patternNode.el;

  const versionRaw = r.string(el, "version");
  let version = SUPPORTED_VERSION;
  const parsedVersion = versionRaw === undefined ? undefined : parseDecimal(versionRaw);
  if (parsedVersion === undefined || !Number.isSafeInteger(parsedVersion) || parsedVersion < 1) {
    r.warn("invalid-value", `The pattern's version is missing or not a positive whole number: "${versionRaw ?? ""}".`);
  } else {
    version = parsedVersion;
  }
  if (version > SUPPORTED_VERSION) {
    r.warn("newer-version", `The file is version ${version}; this reader supports version ${SUPPORTED_VERSION}.`);
  }
  const units = r.string(el, "units");
  if (units !== "mm") {
    r.warn("invalid-value", `The pattern's units must be "mm", not "${units ?? ""}".`);
  }

  const pattern: Pattern = { version, units: "mm", fabrics: [], regions: [], edges: [], foreign: [] };
  // Kept as written so that rewriting the file does not quietly turn "px" into "mm".
  if (units !== undefined && units !== "mm") pattern.rawUnits = units;
  const extra = extraAttributes(el, ["version", "units", "scheme"]);
  if (extra) pattern.extra = extra;
  const schemeName = r.string(el, "scheme");
  if (schemeName !== undefined) pattern.scheme = schemeName;

  // Everything under the pattern that is not the first board or a container
  // goes to `foreign`, including kns elements a newer version added.
  let boardNode: Node | undefined;
  const fabricsNodes: Node[] = [];
  const regionsNodes: Node[] = [];
  const edgesNodes: Node[] = [];
  const schemesNodes: Node[] = [];
  for (const kid of tree.kids(patternNode)) {
    if (isKns(kid, "board") && !boardNode) boardNode = kid;
    else if (isKns(kid, "fabrics")) fabricsNodes.push(kid);
    else if (isKns(kid, "regions")) regionsNodes.push(kid);
    else if (isKns(kid, "edges")) edgesNodes.push(kid);
    else if (isKns(kid, "schemes")) schemesNodes.push(kid);
    else pattern.foreign.push(tree.foreignText(kid));
  }

  if (boardNode) {
    const boardElement = boardNode.el;
    const x = r.number(boardElement, "x", "The board");
    const y = r.number(boardElement, "y", "The board");
    const width = r.number(boardElement, "width", "The board");
    const height = r.number(boardElement, "height", "The board");
    if (x === undefined || y === undefined || width === undefined || height === undefined) {
      r.warn("missing-required", "The board is missing x, y, width or height, so it was dropped.");
    } else if (width <= 0 || height <= 0) {
      r.warn("invalid-value", "The board's width and height must be greater than zero, so it was dropped.");
    } else {
      const board: Board = { x, y, width, height };
      const boardExtra = extraAttributes(boardElement, ["x", "y", "width", "height"]);
      if (boardExtra) board.extra = boardExtra;
      const boardForeign = r.foreignKids(boardNode);
      if (boardForeign) board.foreign = boardForeign;
      pattern.board = board;
    }
  }

  const { fabrics, fabricIds } = readFabrics(r, fabricsNodes);
  pattern.fabrics = fabrics;

  const regionIds = new Set<string>();
  for (const container of regionsNodes) {
    for (const regionNode of tree.kids(container).filter((k) => isKns(k, "region"))) {
      const re = regionNode.el;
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
      if (tuck !== undefined) {
        if (Number.isSafeInteger(tuck) && tuck >= 1) region.tuck = tuck;
        else r.warn("invalid-value", `Region "${id}" has a tuck that is not a whole number from 1: "${re.getAttribute("tuck")}".`, id);
      }
      const regionExtra = extraAttributes(re, ["id", "x", "y", "fabric", "label", "tuck"]);
      if (regionExtra) region.extra = regionExtra;
      const regionForeign = r.foreignKids(regionNode);
      if (regionForeign) region.foreign = regionForeign;
      pattern.regions.push(region);
    }
  }

  pattern.edges = readEdges(r, edgesNodes);

  const schemes: Scheme[] = [];
  const schemeIds = new Set<string>();
  for (const container of schemesNodes) {
    for (const schemeNode of tree.kids(container).filter((k) => isKns(k, "scheme"))) {
      const scheme = readScheme(r, schemeNode, regionIds);
      if (!scheme) continue;
      if (schemeIds.has(scheme.id)) r.warn("duplicate-id", `More than one scheme has the id "${scheme.id}".`, scheme.id);
      schemeIds.add(scheme.id);
      schemes.push(scheme);
    }
  }
  if (schemes.length > 0) pattern.schemes = schemes;

  const containers: NonNullable<Pattern["containers"]> = {};
  const fabricsExtras = r.container(fabricsNodes, "fabric");
  if (fabricsExtras) containers.fabrics = fabricsExtras;
  const regionsExtras = r.container(regionsNodes, "region");
  if (regionsExtras) containers.regions = regionsExtras;
  const edgesExtras = r.container(edgesNodes, "edge");
  if (edgesExtras) containers.edges = edgesExtras;
  const schemesExtras = r.container(schemesNodes, "scheme");
  if (schemesExtras) containers.schemes = schemesExtras;
  if (Object.keys(containers).length > 0) pattern.containers = containers;

  return { pattern, warnings: r.warnings };
}
