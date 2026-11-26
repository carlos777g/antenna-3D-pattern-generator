import type { AnalyticalPatternResponse, Pattern3d, PatternSample } from "schema";

export interface CartesianPoint {
  x: number;
  y: number;
  z: number;
}

export interface PatternProbe {
  thetaDeg: number;
  phiDeg: number;
  magnitudeDb: number;
}

/** Finds the nearest stored angular sample to a point in the antenna frame. */
export function probePatternAtPoint(
  point: CartesianPoint,
  pattern: Pattern3d,
  sourcePattern: PatternSample[],
): PatternProbe | null {
  const radius = Math.hypot(point.x, point.y, point.z);
  if (!Number.isFinite(radius) || radius === 0 || sourcePattern.length === 0) return null;

  const theta = (Math.acos(Math.max(-1, Math.min(1, point.z / radius))) * 180) / Math.PI;
  const phi = ((Math.atan2(point.y, point.x) * 180) / Math.PI + 360) % 360;
  const thetaIndex = Math.max(
    0,
    Math.min(
      pattern.thetaDeg.count - 1,
      Math.round((theta - pattern.thetaDeg.start) / pattern.thetaDeg.stepDeg),
    ),
  );
  const phiOffset = (phi - pattern.phiDeg.start + 360) % 360;
  const phiIndex = Math.round(phiOffset / pattern.phiDeg.stepDeg) % pattern.phiDeg.count;
  const thetaDeg = pattern.thetaDeg.start + thetaIndex * pattern.thetaDeg.stepDeg;
  const phiDeg = pattern.phiDeg.start + phiIndex * pattern.phiDeg.stepDeg;
  const sourceSample = sourcePattern.reduce((nearest, sample) =>
    Math.abs(sample.angleDeg - thetaDeg) < Math.abs(nearest.angleDeg - thetaDeg)
      ? sample
      : nearest,
  );

  return {
    thetaDeg,
    phiDeg,
    magnitudeDb: sourceSample.magnitudeDb,
  };
}

/** Finds the nearest interior analytic sample at a point in the antenna frame. */
export function probeAnalyticalPatternAtPoint(
  point: CartesianPoint,
  pattern: AnalyticalPatternResponse,
): PatternProbe | null {
  const radius = Math.hypot(point.x, point.y, point.z);
  if (!Number.isFinite(radius) || radius === 0) return null;

  const theta = Math.acos(Math.max(-1, Math.min(1, point.z / radius)));
  const phi = (Math.atan2(point.y, point.x) + 2 * Math.PI) % (2 * Math.PI);
  const thetaIndex = Math.max(
    1,
    Math.min(pattern.theta_steps - 1, Math.round(theta * pattern.theta_steps / Math.PI)),
  );
  const phiIndex = Math.round(phi * pattern.phi_steps / (2 * Math.PI)) % pattern.phi_steps;
  const sampleIndex = (thetaIndex - 1) * pattern.phi_steps + phiIndex;
  const magnitudeDb = pattern.level_db[sampleIndex];
  if (magnitudeDb === undefined || !Number.isFinite(magnitudeDb)) return null;

  return {
    thetaDeg: (thetaIndex * 180) / pattern.theta_steps,
    phiDeg: (phiIndex * 360) / pattern.phi_steps,
    magnitudeDb,
  };
}
