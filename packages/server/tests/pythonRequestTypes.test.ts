import type { PythonRequest } from "../src/types.js";
import { describe, expect, it } from "vitest";

const patentRequest: PythonRequest = {
  plane: "XZ",
  reconstructionMethod: "patent",
  angularStepDeg: 1,
  extractedSession: {
    schemaVersion: 1,
    sourceType: "image",
    plane: "XZ",
    metadata: { provider: null, antennaType: null, polarization: null },
    reconstructionMethod: null,
    views: [],
    computed: { directivityDb: null, efficiency: null },
  },
};

const patentImageRequest: PythonRequest = {
  plane: "XZ",
  reconstructionMethod: "patent",
  angularStepDeg: 1,
  provider: "test",
  xyImagePath: "/tmp/xy.png",
  xzImagePath: "/tmp/xz.png",
  horizontalFrontAngleDeg: 0,
  verticalFrontAngleDeg: 0,
};

// @ts-expect-error Patent image requests use the fixed XZ top-level plane.
const invalidPatentImagePlane: PythonRequest = { ...patentImageRequest, plane: "YZ" };

// @ts-expect-error Patent reconstruction is defined only for the XZ top-level plane.
const invalidPatentPlane: PythonRequest = { ...patentRequest, plane: "YZ" };

describe("PythonRequest compile-time contract", () => {
  it("keeps patent requests constrained to XZ", () => {
    expect(patentRequest.plane).toBe("XZ");
    expect(invalidPatentPlane.plane).toBe("YZ");
    expect(patentImageRequest.xyImagePath).toContain("xy.png");
    expect(invalidPatentImagePlane.plane).toBe("YZ");
  });
});
