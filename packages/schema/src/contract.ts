/**
 * Types for the unified data contract.
 * `docs/data-schema.md` is the source of truth; this file follows it and
 * never defines schema on its own.
 */

export type SourceType = "image" | "analytic";
export type Plane = "XY" | "XZ" | "YZ";
export type ReconstructionMethod = "revolution" | "patent";

export type AnalyticalQuantity = "field" | "power" | "dB";

/** Request to sample a user expression on a spherical angular grid. */
export interface AnalyticalPatternRequest {
  expression: string;
  quantity: AnalyticalQuantity;
  dynamic_range_db?: number;
  theta_steps?: number;
  phi_steps?: number;
  linear_scale?: boolean;
}

/** Non-session renderer response from POST /api/pattern/analytical. */
export interface AnalyticalPatternResponse {
  theta_steps: number;
  phi_steps: number;
  /** Row-major interior rings: (theta_steps - 1) * phi_steps values. */
  radii: number[];
  /** Normalized power in dB, in the same row-major layout as radii. */
  level_db: number[];
  pole_north_radius: number;
  pole_south_radius: number;
  invalid_sample_count: number;
  /** Maximum power before normalization. */
  max_value: number;
}

export type AnalyticalPatternErrorCode =
  | "INVALID_REQUEST"
  | "EMPTY"
  | "TOO_LONG"
  | "SYNTAX"
  | "FORBIDDEN_NODE"
  | "UNKNOWN_SYMBOL"
  | "UNKNOWN_FUNCTION"
  | "TOO_COMPLEX"
  | "NO_VALID_SAMPLES";

export interface AnalyticalPatternErrorPayload {
  code: AnalyticalPatternErrorCode;
  message: string;
  /** Zero-based expression offset, or null when the error has no position. */
  position: number | null;
}

/** "axial" for the revolution method, "none" for the patent method. */
export type SymmetryAssumption = "axial" | "none";

/** An inclusive angular axis sampled at a fixed step, in degrees. */
export interface AngularAxis {
  start: number;
  stop: number;
  stepDeg: number;
  count: number;
}

export interface PatternSample {
  angleDeg: number;
  magnitudeDb: number;
}

export interface PatternView {
  plane: Plane;
  /** Raw chart angle aligned with the canonical front; defaults to 0. */
  frontAngleDeg?: number;
  pattern: PatternSample[];
}

/**
 * The reconstructed 3D pattern: a uniform spherical grid of magnitudes in
 * the physical Z-up frame. `magnitudeDb` is row-major with theta as the
 * outer index, so the value at (i, j) is magnitudeDb[i * phiDeg.count + j].
 */
export interface Pattern3d {
  thetaDeg: AngularAxis;
  phiDeg: AngularAxis;
  magnitudeDb: number[];
  rangeDb: { min: number; max: number };
  symmetryAssumption: SymmetryAssumption;
}

export interface ReconstructionDiagnostics {
  frontBackDifferenceDb: number | null;
  normalizationFallbackUsed?: boolean;
  clampedSampleCount?: number;
  equatorMaxDeviationDb?: number;
  northPolePhiVariance?: number;
  southPolePhiVariance?: number;
}

export interface SessionDocument {
  schemaVersion: 1;
  sourceType: SourceType;
  plane: Plane;
  metadata: {
    provider: string | null;
    antennaType: string | null;
    polarization: string | null;
  };
  reconstructionMethod: ReconstructionMethod | null;
  views: PatternView[];
  /** Absent until reconstruction has run. */
  pattern3d?: Pattern3d;
  /** Present when a reconstruction method reports algorithm diagnostics. */
  diagnostics?: ReconstructionDiagnostics;
  computed: {
    directivityDb: number | null;
    efficiency: number | null;
  };
}
