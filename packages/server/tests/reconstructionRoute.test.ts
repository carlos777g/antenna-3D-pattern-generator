import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";

async function makePythonStub(fails = false): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "antenna-server-python-"));
  const entryPoint = join(directory, "stub.js");
  const source = fails
    ? "process.stderr.write('stub failed\\n'); process.exit(7);"
    : `let input = "";
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  const magnitudeDb = Array(181 * 360).fill(0);
  process.stdout.write(JSON.stringify({
    schemaVersion: 1,
    sourceType: "image",
    plane: "XZ",
    metadata: { provider: "stub", antennaType: null, polarization: null },
    reconstructionMethod: "revolution",
    views: [],
    pattern3d: {
      thetaDeg: { start: 0, stop: 180, stepDeg: 1, count: 181 },
      phiDeg: { start: 0, stop: 359, stepDeg: 1, count: 360 },
      magnitudeDb,
      rangeDb: { min: 0, max: 0 },
      symmetryAssumption: "axial"
    },
    diagnostics: { frontBackDifferenceDb: 0 },
    computed: { directivityDb: null, efficiency: null }
  }));
});`;
  await writeFile(entryPoint, source, "utf8");
  return entryPoint;
}

async function makeApp(fails = false) {
  const sessionsDirectory = await mkdtemp(join(tmpdir(), "antenna-sessions-"));
  const temporaryDirectory = await mkdtemp(join(tmpdir(), "antenna-uploads-"));
  const pythonEntryPoint = await makePythonStub(fails);
  return {
    app: createApp({
      pythonExecutable: process.execPath,
      pythonEntryPoint,
      sessionsDirectory,
      temporaryDirectory,
      limits: {
        uploadBytes: 1024 * 1024,
        pythonOutputBytes: 4 * 1024 * 1024,
        pythonTimeoutMs: 2000,
      },
    }),
    sessionsDirectory,
    temporaryDirectory,
  };
}

function validRequest(app: ReturnType<typeof createApp>) {
  return request(app)
    .post("/api/reconstruction")
    .field("provider", "stub")
    .field("antennaType", "dipole")
    .field("polarization", "vertical")
    .field("plane", "XZ")
    .field("reconstructionMethod", "revolution")
    .attach("image", Buffer.from("fake png"), {
      filename: "input.png",
      contentType: "image/png",
    });
}

describe("POST /api/reconstruction", () => {
  it("runs Python, persists one session, and returns pattern3d", async () => {
    const context = await makeApp();

    const response = await validRequest(context.app);

    expect(response.status).toBe(201);
    expect(response.body.schemaVersion).toBe(1);
    expect(response.body.pattern3d.magnitudeDb).toHaveLength(181 * 360);
    expect(response.body.pattern3d.symmetryAssumption).toBe("axial");
    const files = await readdir(context.sessionsDirectory);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[0-9a-f-]{36}\.json$/);
    await expect(readdir(context.temporaryDirectory)).resolves.toEqual([]);
  });

  it("returns the persisted session through GET", async () => {
    const context = await makeApp();
    const created = await validRequest(context.app);
    const id = created.body.sessionId as string;

    const response = await request(context.app).get(`/api/sessions/${id}`);

    expect(response.status).toBe(200);
    expect(response.body.pattern3d.symmetryAssumption).toBe("axial");
  });

  it("rejects a request without an image", async () => {
    const context = await makeApp();

    const response = await request(context.app)
      .post("/api/reconstruction")
      .field("provider", "stub")
      .field("plane", "XZ")
      .field("reconstructionMethod", "revolution");

    expect(response.status).toBe(400);
  });

  it("rejects a non-image upload", async () => {
    const context = await makeApp();

    const response = await request(context.app)
      .post("/api/reconstruction")
      .field("provider", "stub")
      .field("plane", "XZ")
      .field("reconstructionMethod", "revolution")
      .attach("image", Buffer.from("not an image"), {
        filename: "input.txt",
        contentType: "text/plain",
      });

    expect(response.status).toBe(400);
  });

  it("maps Python failures to a gateway error and cleans uploads", async () => {
    const context = await makeApp(true);

    const response = await validRequest(context.app);

    expect(response.status).toBe(502);
    await expect(readdir(context.temporaryDirectory)).resolves.toEqual([]);
    await expect(readdir(context.sessionsDirectory)).resolves.toEqual([]);
  });
});
