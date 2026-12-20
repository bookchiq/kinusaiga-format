import { DOMParser, onErrorStopParsing, type Document } from "@xmldom/xmldom";

export const KNS_NAMESPACE = "https://makyrie.com/ns/kinusaiga/1";
export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
export const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";

export function parseXml(text: string): Document {
  // A byte-order mark is not part of the XML text, but the parser rejects it.
  // Only the parser input is trimmed: the scanner and the writer keep the
  // original text, so the mark survives a rewrite.
  const parser = new DOMParser({ onError: onErrorStopParsing });
  return parser.parseFromString(text.startsWith("\uFEFF") ? text.slice(1) : text, "image/svg+xml");
}

/**
 * Where an element sits in the source text. The writer edits by character
 * offset so that bytes outside the metadata stay exactly as they were.
 */
export interface ScannedElement {
  /** The qualified name as written. */
  name: string;
  /** The namespace the name resolves to, or null when it has none. */
  namespace: string | null;
  /** Offset of the `<` that opens the start tag. */
  start: number;
  /** Offset just after the `>` that closes the start tag. */
  startTagEnd: number;
  /** Offset of the `</` that opens the end tag; equals `end` for an empty-element tag. */
  closeStart: number;
  /** Offset just after the element's end tag, or after its start tag when self-closing. */
  end: number;
  selfClosing: boolean;
  /** Index of the parent in the scan result, or -1 for the root. */
  parent: number;
  /** Attribute names as written, with their raw (still escaped) values. */
  attributes: Array<{ name: string; value: string }>;
  /**
   * Only the namespace declarations this element makes itself, with their
   * values decoded. Keeping one scope per element would cost memory
   * proportional to the square of the nesting depth; a lookup walks up the
   * parent links instead.
   */
  declarations: Array<{ prefix: string; uri: string }>;
  /** The default namespace in force on this element, resolved once during the scan. */
  defaultNamespace: string | null;
}

const ATTRIBUTE = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

const PREDEFINED_ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

/**
 * Turns the raw text of an attribute value into the value a DOM reader sees:
 * line breaks and tabs become spaces, then entity and character references
 * are decoded. The DOM reader and the scanner must agree on a namespace URI,
 * or they can pick different elements as the pattern.
 */
export function decodeAttributeValue(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\t\n]/g, " ")
    .replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|(lt|gt|amp|quot|apos));/g, (match, hex?: string, dec?: string, name?: string) => {
      if (name !== undefined) return PREDEFINED_ENTITIES[name]!;
      const code = hex !== undefined ? parseInt(hex, 16) : parseInt(dec!, 10);
      return code > 0x10ffff ? match : String.fromCodePoint(code);
    });
}

/** Escapes a value for use inside a double-quoted attribute. */
export function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\t/g, "&#9;")
    .replace(/\n/g, "&#10;")
    .replace(/\r/g, "&#13;");
}

/**
 * Lists every element in already-verified well-formed XML text, in document
 * order, with its position and namespace.
 */
export function scanElements(text: string): ScannedElement[] {
  const elements: ScannedElement[] = [];
  const open: number[] = [];
  let pos = 0;
  while (pos < text.length) {
    const lt = text.indexOf("<", pos);
    if (lt === -1) break;
    if (text.startsWith("<!--", lt)) {
      pos = text.indexOf("-->", lt + 4) + 3;
    } else if (text.startsWith("<![CDATA[", lt)) {
      pos = text.indexOf("]]>", lt + 9) + 3;
    } else if (text.startsWith("<?", lt)) {
      pos = text.indexOf("?>", lt + 2) + 2;
    } else if (text.startsWith("<!", lt)) {
      // A doctype, possibly with an internal subset in square brackets.
      let depth = 0;
      let i = lt + 2;
      for (; i < text.length; i++) {
        const c = text[i];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth === 0) break;
      }
      pos = i + 1;
    } else if (text.startsWith("</", lt)) {
      const gt = text.indexOf(">", lt);
      const index = open.pop();
      if (index !== undefined) {
        elements[index]!.closeStart = lt;
        elements[index]!.end = gt + 1;
      }
      pos = gt + 1;
    } else {
      const nameMatch = /[^\s/>]+/y;
      nameMatch.lastIndex = lt + 1;
      const name = nameMatch.exec(text)![0];
      let at = lt + 1 + name.length;
      const attributes: Array<{ name: string; value: string }> = [];
      for (;;) {
        ATTRIBUTE.lastIndex = at;
        const m = ATTRIBUTE.exec(text);
        if (!m) break;
        attributes.push({ name: m[1]!, value: m[2] ?? m[3] ?? "" });
        at = ATTRIBUTE.lastIndex;
      }
      while (/\s/.test(text[at]!)) at++;
      const selfClosing = text[at] === "/";
      const startTagEnd = at + (selfClosing ? 2 : 1);
      const parent = open.length > 0 ? open[open.length - 1]! : -1;
      const declarations: Array<{ prefix: string; uri: string }> = [];
      // A file with no default namespace of its own is read as SVG, as the
      // DOM reader does, so the root's scope starts with that default.
      let defaultNamespace: string | null = parent >= 0 ? elements[parent]!.defaultNamespace : SVG_NAMESPACE;
      for (const attr of attributes) {
        if (attr.name === "xmlns") {
          const uri = decodeAttributeValue(attr.value);
          declarations.push({ prefix: "", uri });
          defaultNamespace = uri === "" ? null : uri;
        } else if (attr.name.startsWith("xmlns:")) {
          declarations.push({ prefix: attr.name.slice(6), uri: decodeAttributeValue(attr.value) });
        }
      }
      const index = elements.length;
      const element: ScannedElement = {
        name,
        namespace: null,
        start: lt,
        startTagEnd,
        closeStart: startTagEnd,
        end: startTagEnd,
        selfClosing,
        parent,
        attributes,
        declarations,
        defaultNamespace,
      };
      elements.push(element);
      const prefix = prefixOf(name);
      element.namespace = prefix === "" ? defaultNamespace : (resolvePrefix(elements, index, prefix)?.uri ?? null);
      if (!selfClosing) open.push(index);
      pos = startTagEnd;
    }
  }
  return elements;
}

/**
 * Finds the namespace a prefix means on an element by walking up the parents.
 * `declaredAt` is the index of the element that declares it, or -1 when the
 * meaning is built in (the `xml` prefix, or the default SVG namespace of a file
 * that declares no default). Returns undefined for a prefix that is never bound.
 */
export function resolvePrefix(
  elements: ScannedElement[],
  index: number,
  prefix: string,
): { uri: string | null; declaredAt: number } | undefined {
  for (let i = index; i >= 0; i = elements[i]!.parent) {
    for (const d of elements[i]!.declarations) {
      if (d.prefix === prefix) return { uri: d.uri === "" ? null : d.uri, declaredAt: i };
    }
  }
  if (prefix === "") return { uri: SVG_NAMESPACE, declaredAt: -1 };
  if (prefix === "xml") return { uri: XML_NAMESPACE, declaredAt: -1 };
  return undefined;
}

export function localName(qualifiedName: string): string {
  return qualifiedName.slice(qualifiedName.indexOf(":") + 1);
}

/** The part of a qualified name before the colon, or "" when there is no colon. */
export function prefixOf(qualifiedName: string): string {
  const colon = qualifiedName.indexOf(":");
  return colon === -1 ? "" : qualifiedName.slice(0, colon);
}

/** Finds the root's `metadata` element and the kns `pattern` element inside it, if any. */
export function findMetadata(elements: ScannedElement[]): { metadata?: ScannedElement; pattern?: ScannedElement } {
  const metadata = elements.find(
    (e) => e.parent === 0 && e.namespace === SVG_NAMESPACE && localName(e.name) === "metadata",
  );
  if (!metadata) return {};
  const metadataIndex = elements.indexOf(metadata);
  const pattern = elements.find(
    (e) => e.parent === metadataIndex && e.namespace === KNS_NAMESPACE && localName(e.name) === "pattern",
  );
  return { metadata, pattern };
}
