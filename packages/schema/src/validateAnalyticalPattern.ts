import type { AnalyticalPatternResponse } from "./contract";

const MIN_THETA_STEPS = 8;
const MAX_THETA_STEPS = 360;
const MIN_PHI_STEPS = 8;
const MAX_PHI_STEPS = 720;
const MIN_LEVEL_DB = -120;

export class AnalyticalPatternValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AnalyticalPatternValidationError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new AnalyticalPatternValidationError(`${name} must be finite`);
  }
  return value;
}

function validateSteps(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new AnalyticalPatternValidationError(`${name} must be an integer in [${min}, ${max}]`);
  }
  return value;
}

function validateArray(
  value: unknown,
  name: "radii" | "level_db",
  expectedLength: number,
): number[] {
  if (!Array.isArray(value) || value.length !== expectedLength) {
    throw new AnalyticalPatternValidationError(
      `${name} must contain ${expectedLength} values`,
    );
  }

  for (let index = 0; index < value.length; index += 1) {
    const sample = finiteNumber(value[index], `${name}[${index}]`);
    if (name === "radii" && (sample < 0 || sample > 1)) {
      throw new AnalyticalPatternValidationError(`${name}[${index}] must be in [0, 1]`);
    }
    if (name === "level_db" && (sample < MIN_LEVEL_DB || sample > 0)) {
      throw new AnalyticalPatternValidationError(
        `${name}[${index}] must be in [${MIN_LEVEL_DB}, 0]`,
      );
    }
  }
  return value as number[];
}

/** Validates the non-session response before it reaches geometry construction. */
export function validateAnalyticalPattern(
  value: unknown,
): asserts value is AnalyticalPatternResponse {
  if (!isRecord(value)) {
    throw new AnalyticalPatternValidationError("response must be an object");
  }

  const thetaSteps = validateSteps(
    value.theta_steps,
    "theta_steps",
    MIN_THETA_STEPS,
    MAX_THETA_STEPS,
  );
  const phiSteps = validateSteps(
    value.phi_steps,
    "phi_steps",
    MIN_PHI_STEPS,
    MAX_PHI_STEPS,
  );
  const expectedLength = (thetaSteps - 1) * phiSteps;
  validateArray(value.radii, "radii", expectedLength);
  validateArray(value.level_db, "level_db", expectedLength);

  for (const name of ["pole_north_radius", "pole_south_radius"] as const) {
    const radius = finiteNumber(value[name], name);
    if (radius < 0 || radius > 1) {
      throw new AnalyticalPatternValidationError(`${name} must be in [0, 1]`);
    }
  }

  if (
    typeof value.invalid_sample_count !== "number" ||
    !Number.isInteger(value.invalid_sample_count) ||
    value.invalid_sample_count < 0
  ) {
    throw new AnalyticalPatternValidationError("invalid_sample_count must be a nonnegative integer");
  }

  const maxValue = finiteNumber(value.max_value, "max_value");
  if (maxValue <= 0) {
    throw new AnalyticalPatternValidationError("max_value must be positive");
  }
}
