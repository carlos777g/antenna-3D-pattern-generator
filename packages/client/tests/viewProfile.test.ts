import { describe, expect, it } from "vitest";
import type { PatternView } from "schema";
import { buildViewProfilePoints } from "../src/core/viewProfile";

const view: PatternView = {
  plane: "XY",
  frontAngleDeg: 0,
  pattern: [
    { angleDeg: 0, magnitudeDb: 0 },
    { angleDeg: 90, magnitudeDb: 0 },
  ],
};

describe("buildViewProfilePoints", () => {
  it("maps samples into their declared physical plane and radial scale", () => {
    const points = buildViewProfilePoints(view, -40, 1);

    expect(points).toHaveLength(2);
    expect(points[0]?.x).toBeCloseTo(1);
    expect(points[0]?.y).toBeCloseTo(0);
    expect(points[0]?.z).toBe(0);
    expect(points[1]?.x).toBeCloseTo(0);
    expect(points[1]?.y).toBeCloseTo(-1);
  });

  it("places an XZ profile in the vertical plane", () => {
    const points = buildViewProfilePoints({ ...view, plane: "XZ" }, -40, 1);

    expect(points[0]?.x).toBeCloseTo(0);
    expect(points[0]?.z).toBeCloseTo(1);
    expect(points[1]?.x).toBeCloseTo(1);
    expect(points[1]?.z).toBeCloseTo(0);
    expect(points[1]?.y).toBe(0);
  });

  it("places a YZ profile boresight on +Z and its 90 degree sample on +Y", () => {
    const points = buildViewProfilePoints({ ...view, plane: "YZ" }, -40, 1);

    expect(points[0]?.z).toBeCloseTo(1);
    expect(points[0]?.y).toBeCloseTo(0);
    expect(points[1]?.z).toBeCloseTo(0);
    expect(points[1]?.y).toBeCloseTo(1);
    expect(points[1]?.x).toBe(0);
  });

  it("aligns the patent XZ contour with the patent's equator-to-boresight angle convention", () => {
    const points = buildViewProfilePoints({
      ...view,
      plane: "XZ",
      pattern: [
        { angleDeg: 0, magnitudeDb: 0 },
        { angleDeg: 270, magnitudeDb: 0 },
      ],
    }, -40, 1, "patent");

    expect(points[0]?.x).toBeCloseTo(1);
    expect(points[0]?.z).toBeCloseTo(0);
    expect(points[1]?.x).toBeCloseTo(0);
    expect(points[1]?.z).toBeCloseTo(1);
  });
});
