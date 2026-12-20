import { DOMParser, ParseError } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { readPattern, writePattern, type Pattern } from "../src/index.js";

const KNS = "https://makyrie.com/ns/kinusaiga/1";
const SVG = "http://www.w3.org/2000/svg";

const bare = `<svg xmlns="${SVG}" width="10mm" height="10mm" viewBox="0 0 10 10"/>`;

const base: Pattern = { version: 1, units: "mm", fabrics: [], regions: [{ id: "r", x: 1, y: 1 }], edges: [], foreign: [] };

function wrap(inner: string, attrs = 'version="1" units="mm"'): string {
  return `<svg xmlns="${SVG}" xmlns:kns="${KNS}"><metadata><kns:pattern ${attrs}>${inner}</kns:pattern></metadata></svg>`;
}

function parse(text: string) {
  return new DOMParser().parseFromString(text, "image/svg+xml");
}

describe("scanning large files", () => {
  it("reads a pattern with thousands of nested namespace-declaring elements quickly", () => {
    const depth = 3000;
    let open = "";
    let close = "";
    for (let i = 0; i < depth; i++) {
      open += `<n${i}:e xmlns:n${i}="urn:n${i}">`;
      close = `</n${i}:e>${close}`;
    }
    const input = wrap(`${open}${close}`);
    const before = performance.now();
    const { pattern, warnings } = readPattern(input);
    const elapsed = performance.now() - before;
    expect(warnings).toEqual([]);
    expect(pattern?.foreign).toHaveLength(1);
    expect(pattern?.foreign[0]).toContain(`<n${depth - 1}:e xmlns:n${depth - 1}="urn:n${depth - 1}">`);
    // Loose on purpose: it took seconds and gigabytes when every element held a copy of its scope.
    expect(elapsed).toBeLessThan(1000);
  });
});

describe("keeping what the reader does not model", () => {
  it("keeps unknown kns elements and attributes from a newer version through a round-trip", () => {
    const input = wrap(
      '<kns:board x="0" y="0" width="10" height="10"/>' +
        '<kns:regions kns:note="n1"><kns:region id="a" x="1" y="2"><kns:hint level="3">h</kns:hint></kns:region></kns:regions>' +
        '<kns:seams><kns:seam from="a"/></kns:seams>',
      'version="2" units="mm"',
    );
    const first = readPattern(input);
    expect(first.warnings.map((w) => w.code)).toEqual(["newer-version"]);
    expect(first.pattern?.foreign).toHaveLength(1);
    const out = writePattern(bare, first.pattern!);
    expect(out).toContain("<kns:seams");
    expect(out).toContain("<kns:seam from=\"a\"/>");
    expect(out).toContain('kns:note="n1"');
    expect(out).toMatch(/<kns:hint [^>]*level="3">h<\/kns:hint>/);
    const again = readPattern(out);
    expect(again.pattern).toEqual(first.pattern);
    expect(again.pattern?.containers?.regions?.extra).toEqual([{ name: "kns:note", namespace: KNS, value: "n1" }]);
    expect(again.pattern?.regions[0]?.foreign).toHaveLength(1);
  });

  it("keeps unknown children of the board, fabrics and edges and of their containers", () => {
    const input = wrap(
      '<kns:board x="0" y="0" width="10" height="10"><x:b xmlns:x="urn:x"/></kns:board>' +
        '<kns:fabrics><kns:fabric id="f"><kns:swatch/></kns:fabric><kns:palette/></kns:fabrics>' +
        '<kns:edges><kns:edge a="a" b="b" x="1" y="1"><kns:weight/></kns:edge></kns:edges>',
    );
    const out = writePattern(bare, readPattern(input).pattern!);
    const again = readPattern(out).pattern!;
    expect(again.board?.foreign).toHaveLength(1);
    expect(again.fabrics[0]?.foreign).toHaveLength(1);
    expect(again.containers?.fabrics?.foreign).toHaveLength(1);
    expect(again.edges[0]?.foreign).toHaveLength(1);
  });

  it("writes a container that has no entries but carries extras", () => {
    const out = writePattern(bare, { ...base, regions: [], containers: { regions: { foreign: ["<kns:later/>"] } } });
    expect(out).toContain("<kns:regions><kns:later/></kns:regions>");
  });

  it("keeps a second board as foreign instead of dropping it", () => {
    const { pattern } = readPattern(
      wrap('<kns:board x="0" y="0" width="1" height="1"/><kns:board x="5" y="5" width="2" height="2"/>'),
    );
    expect(pattern?.board?.width).toBe(1);
    expect(pattern?.foreign).toHaveLength(1);
  });

  it("keeps an unknown edge tag as it was written", () => {
    const input = wrap('<kns:edges><kns:edge a="a" b="b" x="1" y="1" tag="maybe"/></kns:edges>');
    const { pattern } = readPattern(input);
    expect(pattern?.edges[0]).toMatchObject({ tag: "distinct", rawTag: "maybe" });
    const out = writePattern(bare, pattern!);
    expect(out).toContain('tag="maybe"');
    // A caller who sets a real tag changes it.
    const changed = writePattern(bare, { ...pattern!, edges: [{ ...pattern!.edges[0]!, tag: "same" }] });
    expect(changed).toContain('tag="same"');
    expect(changed).not.toContain("maybe");
  });

  it("keeps units as written when they are not mm", () => {
    const input = wrap('<kns:regions><kns:region id="r" x="1" y="1"/></kns:regions>', 'version="1" units="px"');
    const { pattern, warnings } = readPattern(input);
    expect(warnings.map((w) => w.code)).toEqual(["invalid-value"]);
    expect(pattern?.rawUnits).toBe("px");
    expect(writePattern(bare, pattern!)).toContain('units="px"');
    expect(writePattern(bare, base)).toContain('units="mm"');
  });
});

describe("foreign elements travel with their namespaces", () => {
  const input =
    `<svg xmlns="${SVG}" xmlns:x="urn:x" xmlns:y="urn:y"><metadata><kns:pattern xmlns:kns="${KNS}" version="1" units="mm">` +
    `<foo xmlns="urn:foo"><x:inner y:flag="1"><bar/></x:inner></foo>` +
    `</kns:pattern></metadata></svg>`;

  it("declares prefixes that descendants use on the outermost foreign element", () => {
    const { pattern } = readPattern(input);
    const text = pattern!.foreign[0]!;
    expect(text.slice(0, text.indexOf(">"))).toContain('xmlns:x="urn:x"');
    expect(text.slice(0, text.indexOf(">"))).toContain('xmlns:y="urn:y"');
    const out = writePattern(bare, pattern!);
    const doc = parse(out);
    expect(doc.getElementsByTagNameNS("urn:x", "inner")).toHaveLength(1);
    expect(doc.getElementsByTagNameNS("urn:foo", "bar")).toHaveLength(1);
    expect(doc.getElementsByTagNameNS("urn:x", "inner")[0]!.getAttributeNS("urn:y", "flag")).toBe("1");
  });

  it("escapes a namespace value when it is quoted again", () => {
    const hostile =
      `<svg xmlns="${SVG}" xmlns:p='urn:a" evil="1' xmlns:q='a&amp;b'><metadata><kns:pattern xmlns:kns="${KNS}" version="1" units="mm">` +
      `<foo p:attr="1" q:other="2"/></kns:pattern></metadata></svg>`;
    const { pattern } = readPattern(hostile);
    const out = writePattern(bare, pattern!);
    const foo = parse(out).getElementsByTagName("foo")[0]!;
    expect(foo.getAttributeNS('urn:a" evil="1', "attr")).toBe("1");
    expect(foo.getAttributeNS("a&b", "other")).toBe("2");
    expect(foo.hasAttribute("evil")).toBe(false);
  });
});

describe("agreement between the scanner and the DOM", () => {
  it("decodes references in xmlns values the way the DOM reader does", () => {
    const decoy = `<p:pattern xmlns:p="https://makyrie.com/ns/kinusaiga/&#49;" version="1" units="mm"><p:regions><p:region id="old" x="1" y="1"/></p:regions></p:pattern>`;
    const input = `<svg xmlns="${SVG}"><metadata>${decoy}</metadata></svg>`;
    expect(readPattern(input).pattern?.regions[0]?.id).toBe("old");
    const out = writePattern(input, { ...base, regions: [{ id: "new", x: 2, y: 2 }] });
    expect(out).not.toContain("old");
    expect(out.match(/<kns:pattern/g)).toHaveLength(1);
    expect(readPattern(out).pattern?.regions[0]?.id).toBe("new");
  });

  it("reads a file with no default namespace as SVG", () => {
    const input = `<svg><metadata><kns:pattern xmlns:kns="${KNS}" version="1" units="mm"><kns:regions><kns:region id="old" x="1" y="1"/></kns:regions></kns:pattern></metadata></svg>`;
    expect(readPattern(input).pattern?.regions[0]?.id).toBe("old");
    const out = writePattern(input, { ...base, regions: [{ id: "new", x: 2, y: 2 }] });
    expect(out.match(/<kns:pattern/g)).toHaveLength(1);
    expect(out.match(/<metadata/g)).toHaveLength(1);
    expect(readPattern(out).pattern?.regions[0]?.id).toBe("new");
  });

  it("refuses to write a result that does not have exactly one pattern in its metadata", () => {
    const twice = `<svg xmlns="${SVG}"><metadata><p:pattern xmlns:p="${KNS}"/><p:pattern xmlns:p="${KNS}"/></metadata></svg>`;
    expect(() => writePattern(twice, base)).toThrow(/2 kns:pattern/);
  });
});

describe("reading numbers and versions strictly", () => {
  it("drops a board with no area", () => {
    for (const size of ['width="0" height="5"', 'width="5" height="-1"']) {
      const { pattern, warnings } = readPattern(wrap(`<kns:board x="0" y="0" ${size}/>`));
      expect(pattern?.board).toBeUndefined();
      expect(warnings.map((w) => w.code)).toEqual(["invalid-value"]);
    }
  });

  it("accepts only the xs:decimal shape", () => {
    const ok = readPattern(wrap('<kns:regions><kns:region id="r" x=" +1.5 " y=".5"/><kns:region id="q" x="2." y="-0.25"/></kns:regions>'));
    expect(ok.warnings).toEqual([]);
    expect(ok.pattern?.regions.map((r) => [r.x, r.y])).toEqual([[1.5, 0.5], [2, -0.25]]);
    for (const bad of ["0x10", "1e3", "Infinity", "NaN", "1,5", "1_0", "--1", ".", "+", "1 2", "١٢"]) {
      const { pattern, warnings } = readPattern(wrap(`<kns:regions><kns:region id="r" x="${bad}" y="1"/></kns:regions>`));
      expect(pattern?.regions, bad).toEqual([]);
      expect(warnings.map((w) => w.code), bad).toEqual(["invalid-value", "missing-required"]);
    }
  });

  it("omits a tuck that is not a whole number from 1", () => {
    for (const tuck of ["0", "-2", "1.5", "1e2", "0x2", "9007199254740993"]) {
      const { pattern, warnings } = readPattern(wrap(`<kns:regions><kns:region id="r" x="1" y="1" tuck="${tuck}"/></kns:regions>`));
      expect(pattern?.regions[0]?.tuck, tuck).toBeUndefined();
      expect(warnings.map((w) => w.code), tuck).toEqual(["invalid-value"]);
    }
    expect(readPattern(wrap('<kns:regions><kns:region id="r" x="1" y="1" tuck=" 3 "/></kns:regions>')).pattern?.regions[0]?.tuck).toBe(3);
  });

  it("checks the version the same way", () => {
    for (const version of ["0", "1.5", "1e0", "0x1", "-1", "", "one"]) {
      const { pattern, warnings } = readPattern(wrap("", `version="${version}" units="mm"`));
      expect(pattern?.version, version).toBe(1);
      expect(warnings.map((w) => w.code), version).toEqual(["invalid-value"]);
    }
    expect(readPattern(wrap("", 'version=" 2 " units="mm"')).pattern?.version).toBe(2);
  });
});

describe("byte-order marks", () => {
  it("reads a file that starts with one and keeps it on write", () => {
    const input = `\uFEFF<svg xmlns="${SVG}"><metadata><kns:pattern xmlns:kns="${KNS}" version="1" units="mm"><kns:regions><kns:region id="a" x="1" y="1"/></kns:regions></kns:pattern></metadata></svg>`;
    expect(readPattern(input).pattern?.regions).toEqual([{ id: "a", x: 1, y: 1 }]);
    const out = writePattern(input, { ...base, regions: [{ id: "b", x: 2, y: 2 }] });
    expect(out.startsWith("\uFEFF<svg")).toBe(true);
    expect(readPattern(out).pattern?.regions).toEqual([{ id: "b", x: 2, y: 2 }]);
    const fromBare = writePattern(`\uFEFF${bare}`, base);
    expect(fromBare.startsWith("\uFEFF<svg")).toBe(true);
    expect(fromBare.match(/\uFEFF/g)).toHaveLength(1);
  });
});

describe("refusing what XML cannot hold", () => {
  it("throws a RangeError for characters outside the XML 1.0 Char production", () => {
    const bad = ["\u0001", "\u0008", "\u000B", "\u000C", "\u001F", "\uFFFE", "\uFFFF", "\uD800", "\uDC00"];
    for (const c of bad) {
      expect(() => writePattern(bare, { ...base, regions: [{ id: `a${c}b`, x: 1, y: 1 }] }), JSON.stringify(c)).toThrow(RangeError);
    }
    expect(() => writePattern(bare, { ...base, regions: [{ id: "r", x: 1, y: 1, label: "bell\u0007" }] })).toThrow(RangeError);
    expect(() => writePattern(bare, { ...base, extra: [{ name: "p:a", namespace: "urn:x\u0001", value: "v" }] })).toThrow(RangeError);
    expect(() => writePattern(bare, { ...base, extra: [{ name: "a", namespace: null, value: "v\u0002" }] })).toThrow(RangeError);
    expect(() => writePattern(bare, { ...base, foreign: ["<x>\u0003</x>"] })).toThrow(RangeError);
  });

  it("writes tabs, line breaks and characters beyond the basic plane", () => {
    const label = "tab\tnew\nline \u{1F9F5}";
    const out = writePattern(bare, { ...base, regions: [{ id: "r", x: 1, y: 1, label }] });
    expect(readPattern(out).pattern?.regions[0]?.label).toBe(label);
  });

  it("refuses control characters in a file's ids when they are written back", () => {
    const { pattern } = readPattern(wrap('<kns:regions><kns:region id="a&#1;b" x="1" y="1"/></kns:regions>'));
    expect(() => writePattern(bare, pattern!)).toThrow(RangeError);
  });

  it("checks extra attribute names and prefixes", () => {
    const withExtra = (name: string, namespace: string | null): Pattern => ({ ...base, extra: [{ name, namespace, value: "v" }] });
    const bad: Array<[string, string | null]> = [
      ["xmlns", null],
      ["xmlns", "urn:x"],
      ["xmlns:p", "urn:x"],
      ["xmlns:p", null],
      ["a b", null],
      ["a=b", null],
      ['a"b', null],
      ["1a", null],
      ["", null],
      ["a:b:c", "urn:x"],
      [":b", "urn:x"],
      ["a:", "urn:x"],
      ["p:a", null],
      ["xml:lang", "urn:x"],
      ["p:a", ""],
      ["p:a", "http://www.w3.org/2000/xmlns/"],
    ];
    for (const [name, namespace] of bad) {
      expect(() => writePattern(bare, withExtra(name, namespace)), `${name} ${namespace}`).toThrow(RangeError);
    }
    expect(() => writePattern(bare, withExtra("xml:lang", "http://www.w3.org/XML/1998/namespace"))).not.toThrow();
    expect(() => writePattern(bare, withExtra("note", null))).not.toThrow();
    expect(() => writePattern(bare, withExtra("p:note", "urn:x"))).not.toThrow();
  });

  it("checks that every foreign string is balanced elements and nothing else", () => {
    const bad = [
      "</kns:pattern></metadata><script/>",
      "</kns:pattern><kns:pattern>",
      "<a>",
      "</a>",
      "text",
      "<a/>text",
      "<a/><!-- c -->",
      " <a/>",
      "<a/><?pi?>",
      "<a",
      "<a></b>",
    ];
    for (const foreign of bad) {
      expect(() => writePattern(bare, { ...base, foreign: [foreign] }), foreign).toThrow(RangeError);
      expect(() => writePattern(bare, { ...base, regions: [{ id: "r", x: 1, y: 1, foreign: [foreign] }] }), foreign).toThrow(RangeError);
    }
    expect(() => writePattern(bare, { ...base, foreign: ["<a/>", "<x:b xmlns:x='urn:x'><c/></x:b>", "<kns:later/>"] })).not.toThrow();
  });
});

describe("hostile files", () => {
  it("refuses internal and external entities", () => {
    const internal = `<!DOCTYPE svg [<!ENTITY e "boom">]><svg xmlns="${SVG}"><metadata>&e;</metadata></svg>`;
    const external = `<!DOCTYPE svg [<!ENTITY e SYSTEM "file:///etc/passwd">]><svg xmlns="${SVG}"><metadata>&e;</metadata></svg>`;
    const inNamespace = `<!DOCTYPE svg [<!ENTITY e "urn:x">]><svg xmlns="${SVG}" xmlns:p="&e;"/>`;
    for (const text of [internal, external, inNamespace]) {
      expect(() => readPattern(text)).toThrow(ParseError);
      expect(() => writePattern(text, base)).toThrow(ParseError);
    }
  });
});
