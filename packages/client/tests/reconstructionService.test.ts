import { afterEach, describe, expect, it, vi } from "vitest";
import { submitReconstruction, type ReconstructionInput } from "../src/core/reconstructionService";
import { isotropic } from "./fixtures/makePattern3d";

afterEach(() => {
  vi.unstubAllGlobals();
});

function input(): ReconstructionInput {
  return {
    image: new File(["png"], "antenna.png", { type: "image/png" }),
    provider: "test-provider",
    antennaType: "dipole",
    polarization: "vertical",
    plane: "XZ",
    reconstructionMethod: "revolution",
  };
}

function responseDocument() {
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
    pattern3d: isotropic(),
    diagnostics: { frontBackDifferenceDb: 0 },
    computed: { directivityDb: null, efficiency: null },
  };
}

describe("submitReconstruction", () => {
  it("sends the typed multipart fields and returns a validated session", async () => {
    const document = responseDocument();
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = init?.body as FormData;
      expect(body.get("provider")).toBe("test-provider");
      expect(body.get("plane")).toBe("XZ");
      expect(body.get("reconstructionMethod")).toBe("revolution");
      expect(body.get("image")).toBeInstanceOf(File);
      expect(init?.headers).toBeUndefined();
      return new Response(JSON.stringify(document), { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(submitReconstruction(input())).resolves.toMatchObject({
      reconstructionMethod: "revolution",
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/reconstruction", expect.any(Object));
  });

  it("reports an HTTP failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "bad request" }), { status: 400 })),
    );

    await expect(submitReconstruction(input())).rejects.toThrow(/bad request/);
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
