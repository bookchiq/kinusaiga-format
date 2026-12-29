import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FABRIC_CLASSES, FABRIC_FINISHES, FABRIC_PRINTS } from "../src/index.js";
import { extractPatterns, svgBlocks, validate } from "./xsd.js";

const spec = readFileSync(new URL("../docs/format.md", import.meta.url), "utf8");

function patternXml(inner: string, attrs = ""): string {
  return `<kns:pattern xmlns:kns="https://makyrie.com/ns/kinusaiga/1" version="1" units="mm"${attrs}>${inner}</kns:pattern>`;
}

function fabricXml(colour: string): string {
  return patternXml(`<kns:fabrics><kns:fabric id="f1" ${colour}/></kns:fabrics>`);
}

describe("kns-1.xsd", () => {
  it("validates the metadata in every enriched example in the spec", () => {
    const patterns = svgBlocks(spec).flatMap(extractPatterns);
    expect(patterns.length).toBeGreaterThan(0);
    for (const xml of patterns) {
      const result = validate(xml);
      expect(result.valid, result.output).toBe(true);
    }
  });

  it("suggests the same fabric words in the spec as in the code", () => {
    for (const [attribute, values] of Object.entries({ class: FABRIC_CLASSES, print: FABRIC_PRINTS, finish: FABRIC_FINISHES })) {
      const row = spec.split("\n").find((line) => line.startsWith(`| \`${attribute}\` |`))!;
      expect([...row.split("|")[3]!.matchAll(/`([^`]+)`/g)].map((m) => m[1])).toEqual([...values]);
    }
  });

  it("validates the metadata in every enriched fixture", () => {
    const dir = new URL("../fixtures/", import.meta.url);
    const patterns = readdirSync(dir)
      .filter((name) => name.endsWith(".svg"))
      .flatMap((name) => extractPatterns(readFileSync(new URL(name, dir), "utf8")));
    expect(patterns.length).toBeGreaterThan(0);
    for (const xml of patterns) {
      const result = validate(xml);
      expect(result.valid, result.output).toBe(true);
    }
  });

  it("accepts extra attributes in the kns namespace and others", () => {
    const xml = patternXml(
      '<kns:regions><kns:region id="r1" x="10" y="10" kns:note="extra" foo="bar"/></kns:regions>',
      ' kns:generator="test-tool"',
    );
    const result = validate(xml);
    expect(result.valid, result.output).toBe(true);
  });

  it("accepts extra child elements from other namespaces", () => {
    const xml = patternXml('<kns:board x="0" y="0" width="10" height="10"/><x:extra xmlns:x="urn:example"/>');
    const result = validate(xml);
    expect(result.valid, result.output).toBe(true);
  });

  it("rejects an edge tag outside same, related and distinct", () => {
    const xml = patternXml('<kns:edges><kns:edge a="r1" b="r2" x="5" y="5" tag="maybe"/></kns:edges>');
    expect(validate(xml).valid).toBe(false);
  });

  it("rejects units other than mm", () => {
    const xml = patternXml("").replace('units="mm"', 'units="px"');
    expect(validate(xml).valid).toBe(false);
  });

  it.each(['L="28"', 'L="-0.1"', 'L="1.01"', 'C="-0.1"', 'h="360"', 'h="-1"'])(
    "rejects a fabric colour outside its OKLCH range: %s",
    (colour) => {
      expect(validate(fabricXml(colour)).valid).toBe(false);
    },
  );

  it.each(['L="0" C="0" h="0"', 'L="1" C="0.4" h="359.9"'])(
    "accepts a fabric colour at the edges of its OKLCH range: %s",
    (colour) => {
      const result = validate(fabricXml(colour));
      expect(result.valid, result.output).toBe(true);
    },
  );
});
