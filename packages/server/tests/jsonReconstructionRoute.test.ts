import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";

const pattern = Array.from({ length: 360 }, (_, index) => ({
  angleDeg: index,
  magnitudeDb: -index / 10,
}));

function session(
  planes: Array<"XY" | "XZ" | "YZ">,
  options: {
    topLevelPlane?: "XY" | "XZ" | "YZ";
    frontAngles?: Partial<Record<"XY" | "XZ" | "YZ", number | null>>;
  } = {},
) {
  return {
    schemaVersion: 1,
    sourceType: "image",
    plane: options.topLevelPlane ?? "XZ",
    metadata: {
      provider: "synthetic",
      antennaType: "test",
      polarization: "vertical",
    },
    reconstructionMethod: null,
    views: planes.map((plane) => ({
      plane,
      ...(options.frontAngles?.[plane] === undefined
        ? {}
        : { frontAngleDeg: options.frontAngles[plane] }),
      pattern,
    })),
    computed: { directivityDb: null, efficiency: null },
  };
}

async function makeApp() {
  const directory = await mkdtemp(join(tmpdir(), "antenna-json-patent-"));
  const sessionsDirectory = join(directory, "sessions");
  const temporaryDirectory = join(directory, "uploads");
  const pythonEntryPoint = join(directory, "python-stub.js");
  await writeFile(
    pythonEntryPoint,
    `let input = "";
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  const request = JSON.parse(input);
  const session = request.extractedSession;
  const angularStepDeg = request.angularStepDeg ?? 1;
  const thetaCount = Math.round(180 / angularStepDeg) + 1;
  const phiCount = Math.round(360 / angularStepDeg);
  const isPatent = request.reconstructionMethod === "patent";
  const response = {
    schemaVersion: 1,
    sourceType: "image",
    plane: request.plane,
    metadata: session.metadata,
    reconstructionMethod: request.reconstructionMethod,
    views: session.views,
    pattern3d: {
      thetaDeg: { start: 0, stop: 180, stepDeg: angularStepDeg, count: thetaCount },
      phiDeg: { start: 0, stop: 360 - angularStepDeg, stepDeg: angularStepDeg, count: phiCount },
      magnitudeDb: Array(thetaCount * phiCount).fill(0),
      rangeDb: { min: 0, max: 0 },
      symmetryAssumption: isPatent ? "none" : "axial"
    },
    diagnostics: isPatent ? {
      frontBackDifferenceDb: null,
      normalizationFallbackUsed: false,
      clampedSampleCount: 0,
      equatorMaxDeviationDb: 0,
      northPolePhiVariance: 0,
      southPolePhiVariance: 0
    } : { frontBackDifferenceDb: 0 },
    computed: session.computed
  };
  process.stdout.write(JSON.stringify(response));
});`,
    "utf8",
  );
  return {
    app: createApp({
      pythonExecutable: process.execPath,
      pythonEntryPoint,
      sessionsDirectory,
      temporaryDirectory,
      enableJsonReconstruction: true,
      limits: {
        uploadBytes: 1024 * 1024,
        pythonOutputBytes: 4 * 1024 * 1024,
        pythonTimeoutMs: 2000,
      },
    }),
    sessionsDirectory,
  };
}

describe("POST /api/reconstruction/from-json", () => {
  it("forwards both patent cuts and persists the selected front angles and diagnostics", async () => {
    const context = await makeApp();
    const input = {
      ...session(["XY", "XZ"], { frontAngles: { XY: 15.5, XZ: 270 } }),
      reconstructionMethod: "patent",
      angularStepDeg: 0.5,
    };

    const response = await request(context.app)
      .post("/api/reconstruction/from-json")
      .send(input);

    expect(response.status).toBe(201);
    expect(response.body.reconstructionMethod).toBe("patent");
    expect(response.body.views.map((view: { plane: string }) => view.plane)).toEqual([
      "XY",
      "XZ",
    ]);
    expect(response.body.views.map((view: { frontAngleDeg: number }) => view.frontAngleDeg))
      .toEqual([15.5, 270]);
    expect(response.body.pattern3d.symmetryAssumption).toBe("none");
    expect(response.body.pattern3d.thetaDeg).toMatchObject({ stepDeg: 0.5, count: 361 });
    expect(response.body.diagnostics).toMatchObject({
      normalizationFallbackUsed: false,
      clampedSampleCount: 0,
    });

    const files = await readdir(context.sessionsDirectory);
    expect(files).toHaveLength(1);
    const persistedFilename = files[0];
    if (persistedFilename === undefined) {
      throw new Error("Expected the reconstructed session to be persisted");
    }
    const persisted = JSON.parse(
      await readFile(join(context.sessionsDirectory, persistedFilename), "utf8"),
    );
    expect(persisted.reconstructionMethod).toBe("patent");
    expect(persisted.views[0].frontAngleDeg).toBe(15.5);
  });

  it("defaults missing patent front angles to zero before forwarding", async () => {
    const context = await makeApp();

    const response = await request(context.app)
      .post("/api/reconstruction/from-json")
      .send({
        ...session(["XY", "XZ"]),
        reconstructionMethod: "patent",
      });

    expect(response.status).toBe(201);
    expect(response.body.views.map((view: { frontAngleDeg: number }) => view.frontAngleDeg))
      .toEqual([0, 0]);
  });

  it("keeps one-view revolution JSON reconstruction available", async () => {
    const context = await makeApp();

    const response = await request(context.app)
      .post("/api/reconstruction/from-json")
      .send({
        ...session(["XZ"]),
        reconstructionMethod: "revolution",
      });

    expect(response.status).toBe(201);
    expect(response.body.reconstructionMethod).toBe("revolution");
    expect(response.body.pattern3d.symmetryAssumption).toBe("axial");
  });

  it.each([
    ["XY", "XY"],
    ["XY", "YZ"],
  ] as const)("rejects invalid patent views: %s + %s", async (firstPlane, secondPlane) => {
    const context = await makeApp();

    const response = await request(context.app)
      .post("/api/reconstruction/from-json")
      .send({
        ...session([firstPlane, secondPlane]),
        reconstructionMethod: "patent",
      });

    expect(response.status).toBe(422);
  });

  it.each([null, -1, 360])(
    "rejects invalid front angle %s",
    async (frontAngleDeg) => {
      const context = await makeApp();

      const response = await request(context.app)
        .post("/api/reconstruction/from-json")
        .send({
          ...session(["XY", "XZ"], { frontAngles: { XY: frontAngleDeg } }),
          reconstructionMethod: "patent",
        });

      expect(response.status).toBe(400);
    },
  );

  it("rejects patent sessions whose top-level plane is not XZ", async () => {
    const context = await makeApp();

    const response = await request(context.app)
      .post("/api/reconstruction/from-json")
      .send({
        ...session(["XY", "XZ"], { topLevelPlane: "XY" }),
        reconstructionMethod: "patent",
      });

    expect(response.status).toBe(422);
  });

  it("rejects unsupported JSON reconstruction methods", async () => {
    const context = await makeApp();

    const response = await request(context.app)
      .post("/api/reconstruction/from-json")
      .send({
        ...session(["XZ"]),
        reconstructionMethod: "analytic",
      });

    expect(response.status).toBe(422);
  });
});
