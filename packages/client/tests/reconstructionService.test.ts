import { afterEach, describe, expect, it, vi } from "vitest";
import {
  submitJsonReconstruction,
  submitReconstruction,
  type ReconstructionInput,
} from "../src/core/reconstructionService";
import { isotropic } from "./fixtures/makePattern3d";

afterEach(() => {
  vi.unstubAllGlobals();
});

function input(angularStepDeg: 1 | 0.5 | 0.2 = 1): ReconstructionInput {
  return {
    image: new File(["png"], "antenna.png", { type: "image/png" }),
    provider: "test-provider",
    antennaType: "dipole",
    polarization: "vertical",
    plane: "XZ",
    reconstructionMethod: "revolution",
    angularStepDeg,
  };
}

function patentInput(): ReconstructionInput {
  return {
    xyImage: new File(["xy"], "same.png", { type: "image/png" }),
    xzImage: new File(["xz"], "same.png", { type: "image/png" }),
    provider: "test-provider",
    antennaType: "dipole",
    polarization: "vertical",
    reconstructionMethod: "patent",
    angularStepDeg: 0.5,
    horizontalFrontAngleDeg: 12.5,
    verticalFrontAngleDeg: 271,
  };
}

function responseDocument(angularStepDeg: 1 | 0.5 | 0.2 = 1) {
  const thetaCount = 180 / angularStepDeg + 1;
  const phiCount = 360 / angularStepDeg;
  return {
    schemaVersion: 1 as const,
    sourceType: "image" as const,
    plane: "XZ" as const,
    metadata: {
      provider: "test-provider",
      antennaType: "dipole",
      polarization: "vertical",
    },
    reconstructionMethod: "revolution" as const,
    views: [],
    pattern3d: angularStepDeg === 1 ? isotropic() : {
      thetaDeg: { start: 0, stop: 180, stepDeg: angularStepDeg, count: thetaCount },
      phiDeg: {
        start: 0,
        stop: 360 - angularStepDeg,
        stepDeg: angularStepDeg,
        count: phiCount,
      },
      magnitudeDb: new Array(thetaCount * phiCount).fill(0),
      rangeDb: { min: 0, max: 0 },
      symmetryAssumption: "axial" as const,
    },
    diagnostics: { frontBackDifferenceDb: 0 },
    computed: { directivityDb: null, efficiency: null },
  };
}

describe("submitReconstruction", () => {
  it("sends the typed multipart fields and returns a validated session", async () => {
    const document = responseDocument(0.5);
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = init?.body as FormData;
      expect(body.get("provider")).toBe("test-provider");
      expect(body.get("plane")).toBe("XZ");
      expect(body.get("reconstructionMethod")).toBe("revolution");
      expect(body.get("angularStepDeg")).toBe("0.5");
      expect(body.get("image")).toBeInstanceOf(File);
      expect(init?.headers).toBeUndefined();
      return new Response(JSON.stringify(document), { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitReconstruction(input(0.5))).resolves.toMatchObject({
      reconstructionMethod: "revolution",
    });
    expect(document.pattern3d?.thetaDeg.count).toBe(361);
    expect(document.pattern3d?.phiDeg.count).toBe(720);
    expect(fetchMock).toHaveBeenCalledWith("/api/reconstruction", expect.any(Object));
  });

  it("posts both patent images and independent angles to the patent endpoint", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = init?.body as FormData;
      expect(body.get("xyImage")).toBeInstanceOf(File);
      expect(body.get("xzImage")).toBeInstanceOf(File);
      expect(body.get("xyImage")).not.toBe(body.get("xzImage"));
      expect(body.get("provider")).toBe("test-provider");
      expect(body.get("reconstructionMethod")).toBe("patent");
      expect(body.get("plane")).toBe("XZ");
      expect(body.get("horizontalFrontAngleDeg")).toBe("12.5");
      expect(body.get("verticalFrontAngleDeg")).toBe("271");
      expect(body.get("angularStepDeg")).toBe("0.5");
      return new Response(JSON.stringify(responseDocument(0.5)), { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await submitReconstruction(patentInput());
    expect(fetchMock).toHaveBeenCalledWith("/api/reconstruction/patent", expect.any(Object));
  });

  it("reports an HTTP failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "bad request" }), { status: 400 })),
    );

    await expect(submitReconstruction(input())).rejects.toThrow(/bad request/);
  });

  it("validates the 0.2-degree response without assuming a 1-degree grid", async () => {
    const document = responseDocument(0.2);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(document), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitReconstruction(input(0.2))).resolves.toMatchObject({
      reconstructionMethod: "revolution",
    });
    expect(document.pattern3d?.thetaDeg.count).toBe(901);
    expect(document.pattern3d?.phiDeg.count).toBe(1800);
  });

  it("rejects a malformed pattern before rendering", async () => {
    const document = responseDocument();
    document.pattern3d.magnitudeDb[7] = -3;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(document), { status: 201 })),
    );

    await expect(submitReconstruction(input())).rejects.toThrow(/pole|pattern/i);
  });
});

describe("submitJsonReconstruction", () => {
  const jsonSession = {
    schemaVersion: 1,
    sourceType: "image",
    plane: "XZ",
    metadata: { provider: "test", antennaType: null, polarization: null },
    reconstructionMethod: null,
    views: [
      { plane: "XY", pattern: [{ angleDeg: 0, magnitudeDb: 0 }] },
      { plane: "XZ", pattern: [{ angleDeg: 0, magnitudeDb: 0 }] },
    ],
    computed: { directivityDb: null, efficiency: null },
  };

  it("posts patent method and independent XY/XZ front angles", async () => {
    const document = responseDocument();
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        reconstructionMethod: string;
        views: Array<{ frontAngleDeg?: number }>;
      };
      expect(body.reconstructionMethod).toBe("patent");
      expect(body.views[0]?.frontAngleDeg).toBe(12.5);
      expect(body.views[1]?.frontAngleDeg).toBe(271);
      return new Response(JSON.stringify(document), { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      submitJsonReconstruction(
        new File([JSON.stringify(jsonSession)], "pattern.json"),
        {
          reconstructionMethod: "patent",
          horizontalFrontAngleDeg: 12.5,
          verticalFrontAngleDeg: 271,
        },
      ),
    ).resolves.toMatchObject({ reconstructionMethod: "revolution" });
  });

  it("preserves one-view revolution JSON while setting its selected method", async () => {
    const oneViewSession = { ...jsonSession, views: [jsonSession.views[1]] };
    const document = responseDocument();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        expect(body).toEqual({ ...oneViewSession, reconstructionMethod: "revolution" });
        return new Response(JSON.stringify(document), { status: 201 });
      }),
    );

    await submitJsonReconstruction(
      new File([JSON.stringify(oneViewSession)], "pattern.json"),
      {
        reconstructionMethod: "revolution",
        horizontalFrontAngleDeg: 0,
        verticalFrontAngleDeg: 0,
      },
    );
  });

  it("rejects non-finite or out-of-range patent front angles before posting", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      submitJsonReconstruction(new File([JSON.stringify(jsonSession)], "pattern.json"), {
        reconstructionMethod: "patent",
        horizontalFrontAngleDeg: Number.NaN,
        verticalFrontAngleDeg: 0,
      }),
    ).rejects.toThrow(/front angle/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
