// Test helpers: pull <kns:pattern> elements out of SVG text and validate them
// against the schema with xmllint.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";

export const KNS_NS = "https://makyrie.com/ns/kinusaiga/1";

const schemaPath = fileURLToPath(new URL("../schema/kns-1.xsd", import.meta.url));

/** Returns each <kns:pattern> element in the SVG as a standalone XML string. */
export function extractPatterns(svg: string): string[] {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const found = doc.getElementsByTagNameNS(KNS_NS, "pattern");
  const serializer = new XMLSerializer();
  const out: string[] = [];
  for (let i = 0; i < found.length; i++) {
    out.push(serializer.serializeToString(found[i]!));
  }
  return out;
}

/** Validates one XML string against kns-1.xsd. Returns xmllint's verdict and messages. */
export function validate(xml: string): { valid: boolean; output: string } {
  try {
    const output = execFileSync("xmllint", ["--noout", "--schema", schemaPath, "-"], {
      input: xml,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    return { valid: true, output };
  } catch (error) {
    const e = error as { status?: number | null; stderr?: string; stdout?: string };
    const output = `${e.stdout ?? ""}${e.stderr ?? ""}`;
    // xmllint exits 3 only when the document fails validation. Any other failure (xmllint missing, the schema
    // not compiling) must fail the test run, or a broken schema would make every "rejects" test pass.
    if (e.status !== 3) throw new Error(`xmllint could not validate (exit ${e.status ?? "none"}): ${output}`);
    return { valid: false, output };
  }
}

/** Returns the contents of every ```svg fenced block in a markdown document. */
export function svgBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  const fence = /```svg\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(markdown)) !== null) {
    blocks.push(match[1]!);
  }
  return blocks;
}
