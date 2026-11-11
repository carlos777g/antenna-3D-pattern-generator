import { afterEach, describe, expect, it, vi } from "vitest";
import { submitReconstruction, type ReconstructionInput } from "../src/core/reconstructionService";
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
