import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { readPattern, writePattern, type Pattern } from "../src/index.js";
import { extractPatterns, validate } from "./xsd.js";

const KNS = "https://makyrie.com/ns/kinusaiga/1";
const root = new URL("..", import.meta.url).pathname;

const linesOnly = `<svg xmlns="http://www.w3.org/2000/svg" width="120mm" height="120mm" viewBox="0 0 120 120">
  <g stroke="#000" stroke-width="0.3" fill="none">
    <line x1="60" y1="0" x2="60" y2="120"/>
    <line x1="0" y1="60" x2="120" y2="60"/>
  </g>
</svg>
`;

const sample: Pattern = {
  version: 1,
  units: "mm",
  board: { x: 0, y: 0, width: 120, height: 120 },
  fabrics: [
    { id: "indigo", name: "Indigo & <cotton>", class: "cotton", print: "solid", finish: "matte", L: 0.39, C: 0.11, h: 274 },
    { id: "sky", name: "Sky cotton" },
  ],
  regions: [
    { id: "nw", x: 30, y: 30, fabric: "indigo", tuck: 1 },
    { id: "ne", x: 90, y: 30, fabric: "sky", label: 'The "top" one', tuck: 2 },
    { id: "s", x: 60, y: 90 },
  ],
  edges: [
    { a: "nw", b: "ne", x: 60, y: 30, tag: "related" },
    { a: "ne", b: "s", x: 75, y: 60, tag: "distinct" },
  ],
  foreign: [],
};

function wrap(inner: string, attrs = 'version="1" units="mm"'): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:kns="${KNS}"><metadata><kns:pattern ${attrs}>${inner}</kns:pattern></metadata></svg>`;
}

describe("readPattern and writePattern", () => {
  it("round-trips a pattern written into a lines-only file", () => {
    const written = writePattern(linesOnly, sample);
    const { pattern, warnings } = readPattern(written);
    expect(warnings).toEqual([]);
    expect(pattern).toEqual(sample);
  });

  it("accepts any fabric type, print and finish without a warning", () => {
    const { pattern, warnings } = readPattern(wrap('<kns:fabrics><kns:fabric id="f" class="oilcloth" print="polka-dot" finish="pearly"/></kns:fabrics>'));
    expect(warnings).toEqual([]);
    expect(pattern!.fabrics).toEqual([{ id: "f", class: "oilcloth", print: "polka-dot", finish: "pearly" }]);
  });

  it("changes only the inserted kns:pattern span in a file with a C2PA-style metadata child", () => {
    const input = `<?xml version='1.0'?>
<svg   xmlns='http://www.w3.org/2000/svg'  width='120mm'
      height = '120mm' viewBox='0 0 120 120' >
  <metadata  >
    <c2pa:manifest xmlns:c2pa='urn:c2pa'>QUJDREVGR0g+PC9tZXRhZGF0YT4=</c2pa:manifest>
  </metadata>
  <line   x1='0' y1='0'   x2='120' y2='120' stroke='#000' />
</svg>
`;
    const first = writePattern(input, sample);
    // The inserted text is the only difference: find where it starts and ends.
    const start = first.indexOf("<kns:pattern");
    const end = first.indexOf("</kns:pattern>") + "</kns:pattern>".length;
    expect(start).toBeGreaterThan(0);
    const inserted = first.slice(start, end);
    expect(first).toBe(input.slice(0, start) + inserted + input.slice(start));
    expect(inserted).toContain(`xmlns:kns="${KNS}"`);
    expect(first.slice(0, input.indexOf("</svg>")).match(/xmlns:kns/g)).toHaveLength(1);
    expect(readPattern(first).pattern).toEqual(sample);

    const changed: Pattern = { ...sample, regions: [{ id: "only", x: 1, y: 2 }], edges: [] };
    const second = writePattern(first, changed);
    const s2 = second.indexOf("<kns:pattern");
    const e2 = second.indexOf("</kns:pattern>") + "</kns:pattern>".length;
    expect(second.slice(0, s2)).toBe(first.slice(0, start));
    expect(second.slice(e2)).toBe(first.slice(end));
    expect(second.match(/<kns:pattern/g)).toHaveLength(1);
    expect(readPattern(second).pattern?.regions).toEqual([{ id: "only", x: 1, y: 2 }]);
  });

  it("finds and replaces a pattern that uses a prefix other than kns", () => {
    const input = `<svg xmlns="http://www.w3.org/2000/svg"><metadata><p:pattern xmlns:p="${KNS}" version="1" units="mm"><p:regions><p:region id="old" x="1" y="1"/></p:regions></p:pattern></metadata><rect/></svg>`;
    expect(readPattern(input).pattern?.regions).toEqual([{ id: "old", x: 1, y: 1 }]);
    const out = writePattern(input, sample);
    expect(out.startsWith('<svg xmlns="http://www.w3.org/2000/svg"><metadata><kns:pattern')).toBe(true);
    expect(out.endsWith("</kns:pattern></metadata><rect/></svg>")).toBe(true);
    expect(out).not.toContain("old");
  });

  it("writes metadata right after the root start tag when there is none", () => {
    const out = writePattern(linesOnly, sample);
    const tagEnd = linesOnly.indexOf(">") + 1;
    expect(out.slice(0, tagEnd)).toBe(linesOnly.slice(0, tagEnd));
    expect(out.slice(tagEnd).startsWith("<metadata><kns:pattern")).toBe(true);
    expect(out.endsWith("</kns:pattern></metadata>" + linesOnly.slice(tagEnd))).toBe(true);
    expect(out.slice(0, tagEnd)).not.toContain("kns");
  });

  it("formats numbers without float noise or exponents", () => {
    const p: Pattern = { ...sample, board: undefined, fabrics: [], edges: [], regions: [
      { id: "r", x: 0.1 + 0.2, y: 1e-7 },
      { id: "q", x: 1234567.5, y: -0.0000004 },
      { id: "t", x: 2, y: 1 / 3 },
    ] };
    const out = writePattern(linesOnly, p);
    expect(out).toContain('x="0.3" y="0"');
    expect(out).toContain('x="1234567.5" y="0"');
    expect(out).toContain('x="2" y="0.333333"');
    expect(out).not.toMatch(/e[-+]?\d/);
  });

  it("reads a file with no kns element as null with no warnings", () => {
    expect(readPattern(linesOnly)).toEqual({ pattern: null, warnings: [] });
  });

  it("reads version 2 best-effort with exactly one warning", () => {
    const { pattern, warnings } = readPattern(
      wrap('<kns:regions><kns:region id="a" x="1" y="2"/></kns:regions>', 'version="2" units="mm"'),
    );
    expect(pattern?.version).toBe(2);
    expect(pattern?.regions).toEqual([{ id: "a", x: 1, y: 2 }]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.code).toBe("newer-version");
  });

  it("treats an unknown edge tag as distinct and warns", () => {
    const { pattern, warnings } = readPattern(
      wrap('<kns:edges><kns:edge a="a" b="b" x="1" y="1" tag="maybe"/><kns:edge a="b" b="c" x="1" y="1"/></kns:edges>'),
    );
    expect(pattern?.edges.map((e) => e.tag)).toEqual(["distinct", "distinct"]);
    expect(warnings.map((w) => w.code)).toEqual(["invalid-value"]);
  });

  it("drops a region missing x or y and names its id", () => {
    const { pattern, warnings } = readPattern(
      wrap('<kns:regions><kns:region id="ok" x="1" y="2"/><kns:region id="bad" x="3"/></kns:regions>'),
    );
    expect(pattern?.regions.map((r) => r.id)).toEqual(["ok"]);
    expect(warnings).toEqual([expect.objectContaining({ code: "missing-required", id: "bad" })]);
  });

  it("drops an edge missing a required attribute", () => {
    const { pattern, warnings } = readPattern(wrap('<kns:edges><kns:edge a="a" b="b" x="1"/></kns:edges>'));
    expect(pattern?.edges).toEqual([]);
    expect(warnings.map((w) => w.code)).toEqual(["missing-required"]);
  });

  it("warns about duplicate ids, unknown fabrics, a non-mm unit and a bad number", () => {
    const { warnings } = readPattern(
      wrap(
        '<kns:fabrics><kns:fabric id="f"/><kns:fabric id="f"/></kns:fabrics>' +
          '<kns:regions><kns:region id="r" x="1" y="1" fabric="nope"/><kns:region id="r" x="2" y="2" fabric="f" tuck="soon"/></kns:regions>',
        'version="1" units="px"',
      ),
    );
    expect(warnings.map((w) => w.code).sort()).toEqual(
      ["duplicate-id", "duplicate-id", "invalid-value", "invalid-value", "unknown-fabric"].sort(),
    );
  });

  it("keeps unknown attributes and foreign child elements through a read-write round-trip", () => {
    const input = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:k="${KNS}" xmlns:x="urn:x"><metadata>` +
      `<k:pattern version="1" units="mm" k:generator="tool &amp; co" x:level="3" flag="y">` +
      `<k:board x="0" y="0" width="10" height="10" note="b"/>` +
      `<k:fabrics><k:fabric id="f" k:dye="indigo"/></k:fabrics>` +
      `<k:regions><k:region id="r" x="1" y="1" x:hint="h"/></k:regions>` +
      `<k:edges><k:edge a="r" b="r2" x="1" y="1" weight="2"/></k:edges>` +
      `<x:extra x:id="1"><x:inner>text</x:inner></x:extra>` +
      `</k:pattern></metadata></svg>`;
    const first = readPattern(input);
    expect(first.warnings).toEqual([]);
    const out = writePattern(linesOnly, first.pattern!);
    const again = readPattern(out);
    expect(again.warnings).toEqual([]);
    // The file used the prefix "k"; the writer declares its own "kns", so only the written prefix differs.
    expect(JSON.parse(JSON.stringify(again.pattern).replaceAll('"kns:', '"k:'))).toEqual(first.pattern);
    expect(readPattern(writePattern(linesOnly, again.pattern!)).pattern).toEqual(again.pattern);
    expect(out).toContain("tool &amp; co");
    expect(out).toContain("<x:inner>text</x:inner>");
    // The output is namespace-correct: the foreign element and the x: attribute resolve to urn:x.
    const doc = new DOMParser().parseFromString(out, "image/svg+xml");
    expect(doc.getElementsByTagNameNS("urn:x", "extra")).toHaveLength(1);
    const pat = doc.getElementsByTagNameNS(KNS, "pattern")[0]!;
    expect(pat.getAttributeNS("urn:x", "level")).toBe("3");
    expect(pat.getAttributeNS(KNS, "generator")).toBe("tool & co");
    expect(pat.getAttribute("flag")).toBe("y");
  });

  it("throws on malformed XML in both functions", () => {
    expect(() => readPattern("<svg><metadata></svg>")).toThrow();
    expect(() => readPattern("not xml at all")).toThrow();
    expect(() => writePattern("<svg><g></svg>", sample)).toThrow();
  });
});

describe("check:imports", () => {
  const script = join(root, "scripts/check-imports.mjs");

  it("passes on the real src directory", () => {
    expect(() => execFileSync("node", [script], { cwd: root, stdio: "pipe" })).not.toThrow();
  });

  it("fails and names the file when a source file imports a Node-only module", () => {
    const dir = mkdtempSync(join(tmpdir(), "kns-imports-"));
    mkdirSync(join(dir, "nested"));
    writeFileSync(join(dir, "ok.ts"), 'import { x } from "@xmldom/xmldom";\nexport const y = x;\n');
    writeFileSync(join(dir, "nested", "bad.ts"), 'import { readFileSync } from "node:fs";\nexport const z = readFileSync;\n');
    let status = 0;
    let output = "";
    try {
      execFileSync("node", [script, dir], { cwd: root, stdio: "pipe" });
    } catch (error) {
      const e = error as { status: number; stdout: Buffer; stderr: Buffer };
      status = e.status;
      output = e.stdout.toString() + e.stderr.toString();
    }
    expect(status).not.toBe(0);
    expect(output).toContain("bad.ts");
    expect(output).toContain("node:fs");
    expect(output).not.toContain("ok.ts");
  });

  it("also catches bare built-in names and dynamic imports", () => {
    const dir = mkdtempSync(join(tmpdir(), "kns-imports-"));
    writeFileSync(join(dir, "a.ts"), 'import path from "path";\n');
    writeFileSync(join(dir, "b.ts"), 'const m = await import("child_process");\n');
    let output = "";
    try {
      execFileSync("node", [script, dir], { cwd: root, stdio: "pipe" });
    } catch (error) {
      const e = error as { stdout: Buffer; stderr: Buffer };
      output = e.stdout.toString() + e.stderr.toString();
    }
    expect(output).toContain("a.ts");
    expect(output).toContain("b.ts");
  });
});

describe("fabric colour (OKLCH)", () => {
  it("reads L, C and h", () => {
    const { pattern, warnings } = readPattern(
      wrap('<kns:fabrics><kns:fabric id="indigo" L="0.39" C="0.11" h="274"/><kns:fabric id="grey" L="0.5" C="0"/></kns:fabrics>'),
    );
    expect(warnings).toEqual([]);
    expect(pattern?.fabrics).toEqual([
      { id: "indigo", L: 0.39, C: 0.11, h: 274 },
      { id: "grey", L: 0.5, C: 0 },
    ]);
  });

  it("warns about and drops values outside their range, keeping the fabric", () => {
    const { pattern, warnings } = readPattern(
      wrap('<kns:fabrics><kns:fabric id="old" L="28" C="-0.1" h="360"/><kns:fabric id="edge" L="1" C="0.4" h="0"/></kns:fabrics>'),
    );
    expect(warnings.map((w) => w.code)).toEqual(["invalid-value", "invalid-value", "invalid-value"]);
    expect(pattern?.fabrics).toEqual([{ id: "old" }, { id: "edge", L: 1, C: 0.4, h: 0 }]);
  });

  it("warns once about a fabric in the older CIELAB form, ignores its colour and keeps a and b", () => {
    const { pattern, warnings } = readPattern(
      wrap('<kns:fabrics><kns:fabric id="light" L="72" a="-4" b="-22"/><kns:fabric id="dark" L="0.5" a="12" b="-38"/></kns:fabrics>'),
    );
    expect(warnings.map((w) => [w.code, w.id])).toEqual([
      ["invalid-value", "light"],
      ["invalid-value", "dark"],
    ]);
    expect(warnings[0]!.message).toContain("older CIELAB form");
    expect(pattern?.fabrics.map((f) => [f.id, f.L, f.C, f.h])).toEqual([
      ["light", undefined, undefined, undefined],
      ["dark", undefined, undefined, undefined],
    ]);
    expect(pattern?.fabrics.map((f) => f.extra?.map((e) => e.name).sort())).toEqual([
      ["a", "b"],
      ["a", "b"],
    ]);
  });

  it("reads an OKLCH colour that still carries a and b from an older file, and keeps them", () => {
    const { pattern, warnings } = readPattern(
      wrap('<kns:fabrics><kns:fabric id="x" L="0.39" C="0.11" h="274" a="12" b="-38"/></kns:fabrics>'),
    );
    expect(warnings).toEqual([]);
    expect(pattern?.fabrics[0]).toMatchObject({ id: "x", L: 0.39, C: 0.11, h: 274 });
    expect(pattern?.fabrics[0]!.extra?.map((e) => e.name).sort()).toEqual(["a", "b"]);
  });
});

describe("fabric palette", () => {
  const dots = (inner: string) => wrap(`<kns:fabrics><kns:fabric id="dots" L="0.38" C="0.12" h="266">${inner}</kns:fabric></kns:fabrics>`);
  const navy = '<kns:color L="0.38" C="0.12" h="266" share="0.61"/>';

  it("round-trips a palette with what other tools added to it", () => {
    const { pattern, warnings } = readPattern(
      dots(`${navy}<kns:color L="0.98" C="0" share="0.39" note="dots"/><x:extra xmlns:x="urn:x"/>`),
    );
    expect(warnings).toEqual([]);
    const fabric = pattern!.fabrics[0]!;
    expect(fabric).toMatchObject({ L: 0.38, C: 0.12, h: 266 });
    expect(fabric.palette).toEqual([
      { L: 0.38, C: 0.12, h: 266, share: 0.61 },
      { L: 0.98, C: 0, share: 0.39, extra: [{ name: "note", namespace: null, value: "dots" }] },
    ]);
    expect(fabric.foreign).toHaveLength(1);

    const written = writePattern(linesOnly, pattern!);
    expect(readPattern(written)).toEqual({ pattern, warnings: [] });
    const result = validate(extractPatterns(written)[0]!);
    expect(result.valid, result.output).toBe(true);
  });

  it.each([
    ["missing-required", 'L="0.98" C="0"'],
    ["missing-required", 'L="0.98" C="0.1" share="0.39"'],
    ["invalid-value", 'L="98" C="0" share="0.39"'],
    ["invalid-value", 'L="0.98" C="0" share="0"'],
    ["invalid-value", 'L="0.98" C="0" share="39%"'],
    ["invalid-value", 'L="0.98" C="none" share="0.39"'],
  ])("drops a bad palette colour with one %s warning and keeps the rest: %s", (code, attrs) => {
    const { pattern, warnings } = readPattern(dots(`${navy}<kns:color ${attrs}/>`));
    expect(warnings.map((w) => [w.code, w.id])).toEqual([[code, "dots"]]);
    expect(pattern!.fabrics[0]!.palette).toEqual([{ L: 0.38, C: 0.12, h: 266, share: 0.61 }]);
    expect(pattern!.fabrics[0]!.foreign).toBeUndefined();
  });
});
