# kinusaiga-format

An open SVG file format for kinusaiga patterns.

A kinusaiga pattern is a set of cut lines on a board. Grooves are cut along the lines, and fabric is tucked into them, one fabric per region. This repository holds:

- [`docs/format.md`](docs/format.md): the format specification.
- [`schema/kns-1.xsd`](schema/kns-1.xsd): the XML Schema for the `<kns:pattern>` metadata element.
- [`fixtures/`](fixtures/) and [`conformance/`](conformance/): small pattern files covering the cases an importer must handle, each with the facts a correct importer should produce.
- [`src/`](src/): a small TypeScript library that reads and writes the `<kns:pattern>` metadata, for Node and the browser.

## The format in brief

A **lines-only** pattern is a plain SVG at real size: `width` and `height` in mm, a matching `viewBox`, and every cut line drawn once as a solid black 0.3 mm stroke. It opens and prints anywhere.

An **enriched** pattern adds a `<kns:pattern>` element inside `<metadata>`. It records the board, the fabrics and their colours, which fabric goes in which region and how neighbouring fabrics relate. It can also hold other sets of fabrics for the same drawing. Regions are never stored as shapes: they are always rebuilt from the cut lines, and the metadata points at them with anchor points.

See the [specification](docs/format.md) for the details and examples.

## Using the library

```bash
npm install @makyrie/kinusaiga-format
```

```ts
import { readPattern, writePattern } from "@makyrie/kinusaiga-format";

const { pattern, warnings } = readPattern(svgText);
// pattern is null when the file has no <kns:pattern> element.

const enriched = writePattern(svgText, {
  version: 1,
  units: "mm",
  board: { x: 0, y: 0, width: 120, height: 120 },
  fabrics: [{ id: "indigo", name: "Indigo cotton" }],
  regions: [{ id: "nw", x: 30, y: 30, fabric: "indigo" }],
  edges: [],
  foreign: [],
});
```

`readPattern` never throws on bad metadata. It returns warnings instead, and throws only when the file isn't well-formed XML.

`writePattern` inserts or replaces only the `<kns:pattern>` element. Every other byte of the file stays as it was.

The library depends only on [`@xmldom/xmldom`](https://github.com/xmldom/xmldom) and uses no Node-only APIs.

The package also ships the spec, the schema, the fixtures and the conformance facts, so a test suite can use them directly, for example `@makyrie/kinusaiga-format/schema/kns-1.xsd` or `@makyrie/kinusaiga-format/conformance/t-junction.json`.

**Signed files:** if a file carries a content-provenance signature, such as a C2PA manifest, writing metadata into it changes its bytes and invalidates the signature.

## Development

```bash
pnpm install
pnpm test
python3 scripts/make_conformance.py --check
```

`pnpm test` runs the library tests, checks that the library imports no Node-only modules, and validates the spec's examples and the enriched fixtures against the schema with `xmllint`.

## Releasing

1. On a branch, bump `version` in `package.json` (for example to `0.2.0`) and open a PR.
2. Merge it into `main`.
3. Tag the merge commit `v` plus the version (`v0.2.0`) and push the tag.
4. Create a GitHub release from that tag.

Publishing the release runs [`publish.yml`](.github/workflows/publish.yml). It checks that the tag matches the version in `package.json`, runs the tests, builds, and publishes to npm through npm trusted publishing, with provenance and no stored token.

## Licences

| What | Licence |
|---|---|
| The specification (`docs/`), the schema (`schema/`), the fixtures (`fixtures/`, `conformance/`) and the fixture generator (`scripts/make_conformance.py`) | [CC0 1.0](LICENSE-CC0), public domain dedication |
| The reader/writer library (`src/`, `test/`), the import check (`scripts/check-imports.mjs`) and the build and CI configuration (`package.json`, `tsconfig.json`, `vitest.config.ts`, `.github/`) | [Apache-2.0](LICENSE) |

You can implement the format in any tool, open or closed, with no conditions.
