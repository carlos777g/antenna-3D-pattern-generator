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
  it("accepts the front/back disagreement diagnostic", () => {
    const session = makeSession({ frontBackDifferenceDb: 2.5 });

    expect(session.diagnostics?.frontBackDifferenceDb).toBe(2.5);
  });

  it("allows a session without diagnostics before reconstruction", () => {
    const session = makeSession();

    expect(session.diagnostics).toBeUndefined();
  });
});
