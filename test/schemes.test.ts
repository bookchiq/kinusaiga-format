import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readPattern, writePattern } from "../src/index.js";
import { extractPatterns, validate } from "./xsd.js";

const KNS = "https://makyrie.com/ns/kinusaiga/1";
const fixture = readFileSync(new URL("../fixtures/enriched-schemes.svg", import.meta.url), "utf8");
const spec = readFileSync(new URL("../docs/format.md", import.meta.url), "utf8");

const wrap = (schemes: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:kns="${KNS}"><metadata><kns:pattern version="1" units="mm">` +
  `<kns:fabrics><kns:fabric id="white" L="0.98" C="0"/></kns:fabrics>` +
  `<kns:regions><kns:region id="a" x="1" y="1" fabric="white"/><kns:region id="b" x="2" y="2"/></kns:regions>` +
  `${schemes}</kns:pattern></metadata></svg>`;

const isValid = (svg: string) => {
  const result = validate(extractPatterns(svg)[0]!);
  expect(result.valid, result.output).toBe(true);
};

describe("schemes", () => {
  it("reads each scheme with its own fabrics, fills and edges, and leaves the pattern's own alone", () => {
    const { pattern, warnings } = readPattern(fixture);
    expect(warnings).toEqual([]);
    expect(pattern!.scheme).toBe("Indigo and gold");
    expect(pattern!.fabrics.map((f) => f.id)).toEqual(["indigo", "sky", "gold"]);
    expect(pattern!.edges).toHaveLength(2);
    expect(pattern!.foreign).toEqual([]);

    const [blue, reds] = pattern!.schemes!;
    expect([blue!.id, blue!.name]).toEqual(["blue-white", "Blue and white"]);
    expect(blue!.fills).toEqual([
      { region: "nw", fabric: "navy" },
      { region: "ne", fabric: "white" },
      { region: "sw", fabric: "white" },
    ]);
    expect(blue!.edges).toEqual([]);
    expect(blue!.fabrics.find((f) => f.id === "white")!.name).toBe("White cotton");
    expect(reds!.fabrics.find((f) => f.id === "white")!.name).toBe("Cream silk");
    expect(reds!.edges.map((e) => e.tag)).toEqual(["related", "distinct"]);
  });

  it("writes back what it read, as a valid file", () => {
    const { pattern } = readPattern(fixture);
    const written = writePattern(fixture, pattern!);
    expect(readPattern(written)).toEqual({ pattern, warnings: [] });
    isValid(written);
  });

  it("has no schemes, and writes none, for a file without them", () => {
    const { pattern } = readPattern(wrap(""));
    expect(pattern).not.toHaveProperty("schemes");
    expect(pattern).not.toHaveProperty("scheme");
    expect(writePattern(wrap(""), pattern!)).not.toContain("scheme");
  });

  it("keeps what other tools added to a scheme", () => {
    const svg = wrap(
      '<kns:schemes by="me"><kns:scheme id="s" stars="5"><kns:fabrics><kns:fabric id="f"/></kns:fabrics>' +
        '<kns:fills count="1"><kns:fill region="a" fabric="f" note="n"/></kns:fills><x:extra xmlns:x="urn:x"/></kns:scheme></kns:schemes>',
    );
    const { pattern, warnings } = readPattern(svg);
    expect(warnings).toEqual([]);
    const written = writePattern(svg, pattern!);
    expect(readPattern(written)).toEqual({ pattern, warnings: [] });
    for (const kept of ['by="me"', 'stars="5"', 'count="1"', 'note="n"', "urn:x"]) expect(written).toContain(kept);
    isValid(written);
  });

  it.each([
    ["missing-required", "<kns:scheme/>", 0],
    ["missing-required", '<kns:scheme id="s"><kns:fills><kns:fill region="a"/></kns:fills></kns:scheme>', 1],
    ["duplicate-id", '<kns:scheme id="s"/><kns:scheme id="s"/>', 2],
    ["duplicate-id", '<kns:scheme id="s"><kns:fabrics><kns:fabric id="f"/></kns:fabrics><kns:fills><kns:fill region="a" fabric="f"/><kns:fill region="a" fabric="f"/></kns:fills></kns:scheme>', 1],
    ["unknown-region", '<kns:scheme id="s"><kns:fabrics><kns:fabric id="f"/></kns:fabrics><kns:fills><kns:fill region="z" fabric="f"/></kns:fills></kns:scheme>', 1],
    // The pattern has a fabric called "white", but this scheme doesn't.
    ["unknown-fabric", '<kns:scheme id="s"><kns:fills><kns:fill region="a" fabric="white"/></kns:fills></kns:scheme>', 1],
  ])("gives one %s warning for %s", (code, schemes, kept) => {
    const { pattern, warnings } = readPattern(wrap(`<kns:schemes>${schemes}</kns:schemes>`));
    expect(warnings.map((w) => w.code)).toEqual([code]);
    expect(pattern!.schemes ?? []).toHaveLength(kept);
  });

  it("keeps both fills of a region in the file's order, so the first can be found", () => {
    const { pattern } = readPattern(
      wrap(
        '<kns:schemes><kns:scheme id="s"><kns:fabrics><kns:fabric id="red"/><kns:fabric id="blue"/></kns:fabrics>' +
          '<kns:fills><kns:fill region="a" fabric="red"/><kns:fill region="a" fabric="blue"/></kns:fills></kns:scheme></kns:schemes>',
      ),
    );
    expect(pattern!.schemes![0]!.fills.find((fill) => fill.region === "a")!.fabric).toBe("red");
  });

  it("validates the example in the spec", () => {
    const example = /```xml\n(<kns:schemes>[\s\S]*?)```/.exec(spec)![1]!;
    const result = validate(`<kns:pattern xmlns:kns="${KNS}" version="1" units="mm">${example}</kns:pattern>`);
    expect(result.valid, result.output).toBe(true);
  });

  it.each(['<kns:scheme/>', '<kns:scheme id="s"><kns:fills><kns:fill region="a"/></kns:fills></kns:scheme>'])(
    "has a schema that rejects %s",
    (scheme) => {
      expect(validate(extractPatterns(wrap(`<kns:schemes>${scheme}</kns:schemes>`))[0]!).valid).toBe(false);
    },
  );
});
