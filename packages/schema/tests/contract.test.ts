import { describe, expect, it } from "vitest";
import type { SessionDocument } from "../src/contract";

function makeSession(diagnostics?: SessionDocument["diagnostics"]): SessionDocument {
  return {
    schemaVersion: 1,
    sourceType: "image",
    plane: "XZ",
    metadata: {
      provider: "test-provider",
      antennaType: "test-antenna",
      polarization: "vertical",
    },
    reconstructionMethod: "revolution",
    views: [],
    ...(diagnostics === undefined ? {} : { diagnostics }),
    computed: {
      directivityDb: null,
      efficiency: null,
    },
  };
}

describe("SessionDocument reconstruction diagnostics", () => {
  it("accepts per-view patent front angles and diagnostics", () => {
    const session: SessionDocument = {
      ...makeSession(),
      reconstructionMethod: "patent",
      views: [
        { plane: "XY", frontAngleDeg: 37.5, pattern: [] },
        { plane: "XZ", frontAngleDeg: 12, pattern: [] },
      ],
      diagnostics: {
        frontBackDifferenceDb: null,
        normalizationFallbackUsed: false,
        clampedSampleCount: 3,
        equatorMaxDeviationDb: 2.1,
        northPolePhiVariance: 0.004,
        southPolePhiVariance: 0.006,
      },
    };

    expect(session.views.map((view) => view.frontAngleDeg)).toEqual([37.5, 12]);
    expect(session.diagnostics?.normalizationFallbackUsed).toBe(false);
    expect(session.diagnostics?.clampedSampleCount).toBe(3);
  });

  it("accepts the front/back disagreement diagnostic", () => {
    const session = makeSession({ frontBackDifferenceDb: 2.5 });

    expect(session.diagnostics?.frontBackDifferenceDb).toBe(2.5);
  });

  it("allows a session without diagnostics before reconstruction", () => {
    const session = makeSession();

    expect(session.diagnostics).toBeUndefined();
  });
});
