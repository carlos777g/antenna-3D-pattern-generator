import { describe, expect, it } from "vitest";
import type { AnalyticalPatternResponse, Pattern3d, PatternSample } from "schema";
import { probeAnalyticalPatternAtPoint, probePatternAtPoint } from "../src/core/patternProbe";

function makePattern(): Pattern3d {
  return {
    thetaDeg: { start: 0, stop: 180, stepDeg: 1, count: 181 },
    phiDeg: { start: 0, stop: 359, stepDeg: 1, count: 360 },
    magnitudeDb: Array.from({ length: 181 * 360 }, (_, index) => {
      const thetaIndex = Math.floor(index / 360);
      return thetaIndex <= 4 ? 0 : -thetaIndex;
    }),
    rangeDb: { min: -180, max: 0 },
    symmetryAssumption: "axial",
  };
}

function makeSourcePattern(): PatternSample[] {
  return Array.from({ length: 360 }, (_, angleDeg) => ({
    angleDeg,
    magnitudeDb: angleDeg <= 4 ? -8.88 : -10 - angleDeg,
  }));
}

function makeAnalyticalPattern(): AnalyticalPatternResponse {
  return {
    theta_steps: 8,
    phi_steps: 8,
    radii: new Array(7 * 8).fill(1),
    level_db: Array.from({ length: 7 * 8 }, (_, index) => index === 0 ? 0 : -index),
    pole_north_radius: 1,
    pole_south_radius: 1,
    invalid_sample_count: 0,
    max_value: 1,
  };
}

describe("probePatternAtPoint", () => {
  it("returns the nearest grid sample and its spherical angles", () => {
    const theta = (3.2 * Math.PI) / 180;
    const phi = (41.2 * Math.PI) / 180;
    const result = probePatternAtPoint(
      { x: Math.sin(theta) * Math.cos(phi), y: Math.sin(theta) * Math.sin(phi), z: Math.cos(theta) },
      makePattern(),
      makeSourcePattern(),
    );

    expect(result).toEqual({ thetaDeg: 3, phiDeg: 41, magnitudeDb: -8.88 });
  });

  it("identifies the last flat sample and the first declining sample", () => {
    const pointAt = (thetaDeg: number) => {
      const theta = (thetaDeg * Math.PI) / 180;
      return { x: Math.sin(theta), y: 0, z: Math.cos(theta) };
    };

    expect(probePatternAtPoint(pointAt(4.4), makePattern(), makeSourcePattern())).toMatchObject({
      thetaDeg: 4,
      magnitudeDb: -8.88,
    });
    expect(probePatternAtPoint(pointAt(4.6), makePattern(), makeSourcePattern())).toMatchObject({
      thetaDeg: 5,
      magnitudeDb: -15,
    });
  });

  it("wraps azimuth around the 360-degree seam", () => {
    const phi = (359.7 * Math.PI) / 180;
    const result = probePatternAtPoint(
      { x: Math.cos(phi), y: Math.sin(phi), z: 0 },
      makePattern(),
      makeSourcePattern(),
    );

    expect(result?.phiDeg).toBe(0);
    expect(result?.thetaDeg).toBe(90);
  });

  it("returns null for the zero vector", () => {
    expect(probePatternAtPoint({ x: 0, y: 0, z: 0 }, makePattern(), makeSourcePattern())).toBeNull();
  });
});

describe("probeAnalyticalPatternAtPoint", () => {
  it("returns the nearest analytic grid value and spherical angles", () => {
    const thetaIndex = 3;
    const phiIndex = 2;
    const theta = thetaIndex * Math.PI / 8;
    const phi = phiIndex * 2 * Math.PI / 8;
    const result = probeAnalyticalPatternAtPoint(
      {
        x: Math.sin(theta) * Math.cos(phi),
        y: Math.sin(theta) * Math.sin(phi),
        z: Math.cos(theta),
      },
      makeAnalyticalPattern(),
    );

    expect(result).toEqual({
      thetaDeg: 67.5,
      phiDeg: 90,
      magnitudeDb: -( (thetaIndex - 1) * 8 + phiIndex ),
    });
  });

  it("uses the nearest interior ring at the poles and wraps the phi seam", () => {
    const pattern = makeAnalyticalPattern();

    expect(probeAnalyticalPatternAtPoint({ x: 0, y: 0, z: 1 }, pattern)).toEqual({
      thetaDeg: 22.5,
      phiDeg: 0,
      magnitudeDb: 0,
    });
    expect(probeAnalyticalPatternAtPoint({ x: 1, y: -0.001, z: 0 }, pattern)?.phiDeg).toBe(0);
    expect(probeAnalyticalPatternAtPoint({ x: 0, y: 0, z: -1 }, pattern)?.thetaDeg).toBe(157.5);
  });

  it("returns null for the zero vector", () => {
    expect(probeAnalyticalPatternAtPoint({ x: 0, y: 0, z: 0 }, makeAnalyticalPattern())).toBeNull();
  });
});
