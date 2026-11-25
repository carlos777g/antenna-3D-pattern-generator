import { describe, expect, it } from "vitest";
import type { AnalyticalPatternResponse } from "schema";
import { ColorMapper } from "../src/core/ColorMapper";
import { AnalyticalGeometryBuilder } from "../src/core/AnalyticalGeometryBuilder";

const THETA_STEPS = 8;
const PHI_STEPS = 8;

function response(radius = 1): AnalyticalPatternResponse {
  return {
    theta_steps: THETA_STEPS,
    phi_steps: PHI_STEPS,
    radii: new Array((THETA_STEPS - 1) * PHI_STEPS).fill(radius),
    level_db: new Array((THETA_STEPS - 1) * PHI_STEPS).fill(0),
    pole_north_radius: radius,
    pole_south_radius: radius,
    invalid_sample_count: 0,
    max_value: 1,
  };
}

function dotAt(geometry: ReturnType<typeof AnalyticalGeometryBuilder.build>, index: number): number {
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  return (
    (position?.getX(index) ?? 0) * (normal?.getX(index) ?? 0) +
    (position?.getY(index) ?? 0) * (normal?.getY(index) ?? 0) +
    (position?.getZ(index) ?? 0) * (normal?.getZ(index) ?? 0)
  );
}

describe("AnalyticalGeometryBuilder", () => {
  it("builds outward pole fans and wraps the seam", () => {
    const geometry = AnalyticalGeometryBuilder.build(response());
    const positions = geometry.attributes.position;
    const indices = geometry.getIndex();
    const expectedVertexCount = 2 + (THETA_STEPS - 1) * PHI_STEPS;
    const firstQuadIndex = PHI_STEPS * 3;
    const finalSeamQuadIndex = firstQuadIndex + (PHI_STEPS - 1) * 6;
    const seamTriangleIndices = new Set(
      Array.from({ length: 6 }, (_, offset) => indices?.getX(finalSeamQuadIndex + offset) ?? -1),
    );

    expect(positions?.count).toBe(expectedVertexCount);
    expect(indices?.array).toBeInstanceOf(Uint32Array);
    expect(indices?.count).toBe(6 * (THETA_STEPS - 1) * PHI_STEPS);
    expect(seamTriangleIndices.has(1)).toBe(true);
    expect(seamTriangleIndices.has(1 + PHI_STEPS)).toBe(true);
    expect(positions?.count).toBe(2 + (THETA_STEPS - 1) * PHI_STEPS);
    for (let index = 0; index < expectedVertexCount; index += 1) {
      expect(dotAt(geometry, index)).toBeGreaterThan(0.99);
    }
    geometry.dispose();
  });

  it("places one north and one south pole in the Z-up frame", () => {
    const geometry = AnalyticalGeometryBuilder.build(response());
    const position = geometry.attributes.position;
    const southPoleIndex = 1 + (THETA_STEPS - 1) * PHI_STEPS;

    expect(position?.getX(0)).toBeCloseTo(0, 6);
    expect(position?.getY(0)).toBeCloseTo(0, 6);
    expect(position?.getZ(0)).toBeCloseTo(1, 6);
    expect(position?.getX(southPoleIndex)).toBeCloseTo(0, 6);
    expect(position?.getY(southPoleIndex)).toBeCloseTo(0, 6);
    expect(position?.getZ(southPoleIndex)).toBeCloseTo(-1, 6);
    geometry.dispose();
  });

  it("uses server radii for position and color without client normalization", () => {
    const pattern = response(0.5);
    pattern.pole_north_radius = 0.2;
    pattern.pole_south_radius = 0.3;
    const geometry = AnalyticalGeometryBuilder.build(pattern);
    const position = geometry.attributes.position;
    const color = geometry.attributes.color;
    const ringZeroIndex = 1;
    const northColor = ColorMapper.jet(0.2);
    const ringColor = ColorMapper.jet(0.5);

    expect(Math.hypot(
      position?.getX(ringZeroIndex) ?? 0,
      position?.getY(ringZeroIndex) ?? 0,
      position?.getZ(ringZeroIndex) ?? 0,
    )).toBeCloseTo(0.5, 6);
    expect(position?.getZ(0)).toBeCloseTo(0.2, 6);
    expect(position?.getZ(1 + (THETA_STEPS - 1) * PHI_STEPS)).toBeCloseTo(-0.3, 6);
    expect(color?.count).toBe(position?.count);
    expect(color?.getX(0)).toBeCloseTo(northColor.r, 6);
    expect(color?.getY(ringZeroIndex)).toBeCloseTo(ringColor.g, 6);
    geometry.dispose();
  });

  it("rejects malformed analytic response data before building geometry", () => {
    const pattern = response();
    pattern.radii.pop();

    expect(() => AnalyticalGeometryBuilder.build(pattern)).toThrow();
  });
});
