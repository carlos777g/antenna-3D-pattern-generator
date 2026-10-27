import { describe, it, expect } from "vitest";
import {
  DEFAULT_FLOOR_DB,
  DEFAULT_RADIUS_GAMMA,
  magnitudeToRadius,
} from "../src/core/radiusMapping";

describe("magnitudeToRadius", () => {
  it("maps the 0 dB maximum to the unit radius", () => {
    expect(magnitudeToRadius(0, -40)).toBe(1);
  });

  it("maps the floor to zero", () => {
    expect(magnitudeToRadius(-40, -40)).toBe(0);
  });

  it("clamps anything below the floor to zero", () => {
    expect(magnitudeToRadius(-60, -40)).toBe(0);
  });

  it("clamps anything above the maximum to one", () => {
    expect(magnitudeToRadius(3, -40)).toBe(1);
  });

  it("is monotonically increasing in magnitude", () => {
    expect(magnitudeToRadius(-10, -40)).toBeGreaterThan(
      magnitudeToRadius(-20, -40),
    );
  });

  it("uses a perceptual gamma to make low dB values visually narrower", () => {
    expect(magnitudeToRadius(-20, -40)).toBeCloseTo(0.5 ** DEFAULT_RADIUS_GAMMA, 10);
    expect(magnitudeToRadius(-30, -40)).toBeLessThan(0.25);
  });

  it("supports the linear display mapping when gamma is one", () => {
    expect(magnitudeToRadius(-20, -40, 1)).toBeCloseTo(0.5, 10);
  });

  it("defaults the floor to -40 dB", () => {
    expect(DEFAULT_FLOOR_DB).toBe(-40);
  });
});
