import type { PatternView } from "schema";
import { magnitudeToRadius } from "./radiusMapping";

export interface ViewProfilePoint {
  x: number;
  y: number;
  z: number;
}

/** Converts a source cut into its declared plane in the physical Z-up frame. */
export function buildViewProfilePoints(
  view: PatternView,
  floorDb: number,
  radiusGamma: number,
): ViewProfilePoint[] {
  const frontAngle = view.frontAngleDeg ?? 0;
  return view.pattern.map(({ angleDeg, magnitudeDb }) => {
    const radius = magnitudeToRadius(magnitudeDb, floorDb, radiusGamma);
    if (view.plane === "XY") {
      const azimuth = ((frontAngle - angleDeg) * Math.PI) / 180;
      return {
        x: radius * Math.cos(azimuth),
        y: radius * Math.sin(azimuth),
        z: 0,
      };
    }

    // Vertical cuts use the extractor's clockwise-from-North convention:
    // 0° is the +Z boresight; increasing angles move toward +X (XZ) or +Y (YZ).
    const polarAngle = ((angleDeg - frontAngle) * Math.PI) / 180;
    const horizontal = radius * Math.sin(polarAngle);
    const vertical = radius * Math.cos(polarAngle);
    if (view.plane === "XZ") return { x: horizontal, y: 0, z: vertical };
    return { x: 0, y: horizontal, z: vertical };
  });
}

/** Returns an SVG polyline for the 2D inset using the same display scaling. */
export function buildViewProfileSvgPoints(
  view: PatternView,
  floorDb: number,
  radiusGamma: number,
): string {
  return buildViewProfilePoints(view, floorDb, radiusGamma)
    .map(({ x, y, z }) => {
      const first = view.plane === "YZ" ? y : x;
      const second = view.plane === "XY" ? y : z;
      return `${(50 + first * 42).toFixed(2)},${(50 - second * 42).toFixed(2)}`;
    })
    .join(" ");
}
