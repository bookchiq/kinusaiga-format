import { DOMParser, onErrorStopParsing, type Document } from "@xmldom/xmldom";

export const KNS_NAMESPACE = "https://makyrie.com/ns/kinusaiga/1";
export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

export function parseXml(text: string): Document {
  const parser = new DOMParser({ onError: onErrorStopParsing });
  return parser.parseFromString(text, "image/svg+xml");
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
  /** Namespace declarations in scope on this element, keyed by prefix ("" is the default). */
  scope: Map<string, string>;
}

const ATTRIBUTE = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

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
      const scope = new Map(parent >= 0 ? elements[parent]!.scope : []);
      for (const attr of attributes) {
        if (attr.name === "xmlns") scope.set("", attr.value);
        else if (attr.name.startsWith("xmlns:")) scope.set(attr.name.slice(6), attr.value);
      }
      const namespace = scope.get(prefixOf(name)) ?? null;
      const index = elements.length;
      elements.push({
        name,
        namespace,
        start: lt,
        startTagEnd,
        closeStart: startTagEnd,
        end: startTagEnd,
        selfClosing,
        parent,
        attributes,
        scope,
      });
      if (!selfClosing) open.push(index);
      pos = startTagEnd;
    }
  }
  return elements;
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
