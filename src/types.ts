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
}

export interface Fabric {
  id: string;
  name?: string;
  class?: string;
  /** CIELAB lightness. */
  L?: number;
  /** CIELAB green-red axis. */
  a?: number;
  /** CIELAB blue-yellow axis. */
  b?: number;
  extra?: ExtraAttribute[];
}

export interface Region {
  id: string;
  /** Anchor point, in mm. */
  x: number;
  y: number;
  fabric?: string;
  label?: string;
  tuck?: number;
  extra?: ExtraAttribute[];
}

export const EDGE_TAGS = ["same", "related", "distinct"] as const;
export type EdgeTagValue = (typeof EDGE_TAGS)[number];

export interface EdgeTag {
  a: string;
  b: string;
  x: number;
  y: number;
  tag: EdgeTagValue;
  extra?: ExtraAttribute[];
}

export interface Pattern {
  version: number;
  units: "mm";
  board?: Board;
  fabrics: Fabric[];
  regions: Region[];
  edges: EdgeTag[];
  /** Child elements from other namespaces, as XML text, kept so they survive a rewrite. */
  foreign: string[];
  extra?: ExtraAttribute[];
}

export type WarningCode =
  | "duplicate-id"
  | "unknown-fabric"
  | "invalid-value"
  | "missing-required"
  | "newer-version";

export interface Warning {
  code: WarningCode;
  message: string;
  /** The id of the fabric or region the warning is about, when there is one. */
  id?: string;
}

export interface ReadResult {
  /** Null when the file has no kns pattern element. */
  pattern: Pattern | null;
  warnings: Warning[];
}
