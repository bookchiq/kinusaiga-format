/** An attribute the reader did not recognise, kept so it survives a rewrite. */
export interface ExtraAttribute {
  /** The qualified name as written in the file, such as `kns:note` or `foo`. */
  name: string;
  /** The namespace the name resolves to, or null for an unprefixed attribute. */
  namespace: string | null;
  value: string;
}

export interface Board {
  x: number;
  y: number;
  width: number;
  height: number;
  extra?: ExtraAttribute[];
  /** Child elements the reader did not recognise, as XML text, kept so they survive a rewrite. */
  foreign?: string[];
}

/** The spec's suggested values for a fabric's `class`. A file may use any other. */
export const FABRIC_CLASSES = [
  "shirting", "cotton", "quilting-cotton", "lawn", "chambray", "linen", "knit", "silk", "satin", "crepe", "velvet", "brocade",
  "lame", "sheer", "synthetic", "flannel", "wool", "felt", "canvas", "denim", "corduroy", "upholstery", "home-decor",
] as const;
/** The spec's suggested values for a fabric's `print`. A file may use any other. */
export const FABRIC_PRINTS = ["solid", "tonal", "small-print", "large-print", "stripe", "plaid"] as const;
/** The spec's suggested values for a fabric's `finish`. A file may use any other. */
export const FABRIC_FINISHES = ["matte", "sheen", "metallic"] as const;

/** One colour of a fabric's palette, in OKLCH. */
export interface PaletteColor {
  /** Lightness, from 0 (black) to 1 (white). */
  L: number;
  /** Chroma, 0 or more. 0 is a neutral grey. */
  C: number;
  /** Hue angle in degrees, from 0 up to but not including 360. Left out only when C is 0. */
  h?: number;
  /** The part of the fabric's area this colour covers, above 0 and up to 1. */
  share: number;
  extra?: ExtraAttribute[];
  /** Child elements the reader did not recognise, as XML text, kept so they survive a rewrite. */
  foreign?: string[];
}

export interface Fabric {
  id: string;
  name?: string;
  /** What the fabric is, such as "cotton". */
  class?: string;
  /** The pattern on it, such as "solid" or "stripe". */
  print?: string;
  /** How it catches light, such as "matte". */
  finish?: string;
  /** OKLCH lightness of the main colour, from 0 (black) to 1 (white). */
  L?: number;
  /** OKLCH chroma of the main colour, 0 or more. 0 is a neutral grey. */
  C?: number;
  /** OKLCH hue angle of the main colour in degrees, from 0 up to but not including 360. Meaningless when C is 0. */
  h?: number;
  /** The fabric's colours, in the file's order. Writers should put the largest share first. */
  palette?: PaletteColor[];
  extra?: ExtraAttribute[];
  /** Child elements the reader did not recognise, as XML text, kept so they survive a rewrite. */
  foreign?: string[];
}

export interface Region {
  id: string;
  /** Anchor point, in mm. */
  x: number;
  y: number;
  fabric?: string;
  label?: string;
  /** The order this region is tucked, a whole number from 1. */
  tuck?: number;
  extra?: ExtraAttribute[];
  /** Child elements the reader did not recognise, as XML text, kept so they survive a rewrite. */
  foreign?: string[];
}

export const EDGE_TAGS = ["same", "related", "distinct"] as const;
export type EdgeTagValue = (typeof EDGE_TAGS)[number];

export interface EdgeTag {
  a: string;
  b: string;
  x: number;
  y: number;
  tag: EdgeTagValue;
  /**
   * The tag text as the file had it, set only when it was not a known tag
   * (`tag` is then "distinct"). The writer emits it while `tag` is still
   * "distinct", so a rewrite does not turn an unknown tag into a known one.
   */
  rawTag?: string;
  extra?: ExtraAttribute[];
  /** Child elements the reader did not recognise, as XML text, kept so they survive a rewrite. */
  foreign?: string[];
}

/** The fabric a scheme gives one region. */
export interface SchemeFill {
  /** The id of one of the pattern's regions. */
  region: string;
  /** The id of one of the scheme's own fabrics. */
  fabric: string;
  extra?: ExtraAttribute[];
  /** Child elements the reader did not recognise, as XML text, kept so they survive a rewrite. */
  foreign?: string[];
}

/** Another set of fabrics for the same drawing. Its fabric ids are its own, and may repeat ids used elsewhere in the file. */
export interface Scheme {
  id: string;
  name?: string;
  fabrics: Fabric[];
  /** As the file lists them. If a region is filled twice, the first fill counts. */
  fills: SchemeFill[];
  /** Used in place of the pattern's own edges. */
  edges: EdgeTag[];
  /** What each container element carries beyond its modelled entries. */
  containers?: {
    fabrics?: ContainerExtras;
    fills?: ContainerExtras;
    edges?: ContainerExtras;
  };
  extra?: ExtraAttribute[];
  /** Child elements the reader did not recognise, as XML text, kept so they survive a rewrite. */
  foreign?: string[];
}

/**
 * What a container such as `fabrics` or `regions` carries besides the
 * entries the library models.
 */
export interface ContainerExtras {
  extra?: ExtraAttribute[];
  /** Child elements other than the modelled entries, as XML text. */
  foreign?: string[];
}

export interface Pattern {
  version: number;
  units: "mm";
  /**
   * The units text as the file had it, set only when it was not "mm". The
   * writer emits it in place of `units`, so a rewrite does not change it.
   */
  rawUnits?: string;
  /** The name of the pattern's own set of fabrics, for a reader that lists it beside `schemes`. */
  scheme?: string;
  board?: Board;
  fabrics: Fabric[];
  regions: Region[];
  edges: EdgeTag[];
  /** Other sets of fabrics for the same drawing, in the file's order. Left out when there are none. */
  schemes?: Scheme[];
  /** What each container element carries beyond its modelled entries. */
  containers?: {
    fabrics?: ContainerExtras;
    regions?: ContainerExtras;
    edges?: ContainerExtras;
    schemes?: ContainerExtras;
  };
  /**
   * Child elements of the pattern that the library does not model, in any
   * namespace (including kns elements from a newer version), as XML text,
   * kept so they survive a rewrite.
   */
  foreign: string[];
  extra?: ExtraAttribute[];
}

export type WarningCode =
  | "duplicate-id"
  | "unknown-fabric"
  | "unknown-region"
  | "invalid-value"
  | "missing-required"
  | "newer-version";

export interface Warning {
  code: WarningCode;
  message: string;
  /** The id of the fabric, region or scheme the warning is about, when there is one. */
  id?: string;
}

export interface ReadResult {
  /** Null when the file has no kns pattern element. */
  pattern: Pattern | null;
  warnings: Warning[];
}
