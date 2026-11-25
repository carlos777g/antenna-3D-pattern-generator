import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";

async function makeContext(options: { fail?: boolean } = {}) {
  const sessionsDirectory = await mkdtemp(join(tmpdir(), "antenna-patent-sessions-"));
  const temporaryDirectory = await mkdtemp(join(tmpdir(), "antenna-patent-uploads-"));
  const capturePath = join(await mkdtemp(join(tmpdir(), "antenna-patent-capture-")), "python-request.json");
  const pythonEntryPoint = join(temporaryDirectory, "stub.js");
  const source = options.fail
    ? `let input = ""; process.stdin.on("data", chunk => input += chunk); process.stdin.on("end", () => { require("fs").writeFileSync(${JSON.stringify(capturePath)}, input); process.stdout.write(JSON.stringify({error:{message:"XY extraction failed: unreadable image"}})); process.exit(2); });`
    : `let input = ""; process.stdin.on("data", chunk => input += chunk); process.stdin.on("end", () => {
      const req = JSON.parse(input); require("fs").writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify({request:req, exists:[require("fs").existsSync(req.xyImagePath), require("fs").existsSync(req.xzImagePath)]}));
      const step = req.angularStepDeg, theta = Math.round(180/step)+1, phi = Math.round(360/step);
      process.stdout.write(JSON.stringify({schemaVersion:1,sourceType:"image",plane:"XZ",metadata:{provider:req.provider,antennaType:req.antennaType??null,polarization:req.polarization??null},reconstructionMethod:"patent",views:[{plane:"XY",frontAngleDeg:req.horizontalFrontAngleDeg,pattern:[]},{plane:"XZ",frontAngleDeg:req.verticalFrontAngleDeg,pattern:[]}],pattern3d:{thetaDeg:{start:0,stop:180,stepDeg:step,count:theta},phiDeg:{start:0,stop:360-step,stepDeg:step,count:phi},magnitudeDb:Array(theta*phi).fill(0),rangeDb:{min:0,max:0},symmetryAssumption:"none"},diagnostics:{frontBackDifferenceDb:null,normalizationFallbackUsed:false,clampedSampleCount:0,equatorMaxDeviationDb:0,northPolePhiVariance:0,southPolePhiVariance:0},computed:{directivityDb:null,efficiency:null}}));
    });`;
  await writeFile(pythonEntryPoint, source, "utf8");
  return {
    app: createApp({
      pythonExecutable: process.execPath,
      pythonEntryPoint,
      sessionsDirectory,
      temporaryDirectory,
      limits: { uploadBytes: 32, pythonOutputBytes: 4 * 1024 * 1024, pythonTimeoutMs: 2000 },
    }),
    sessionsDirectory,
    temporaryDirectory,
    capturePath,
  };
}

function patentRequest(app: ReturnType<typeof createApp>, names = ["same.png", "same.png"]) {
  return request(app)
    .post("/api/reconstruction/patent")
    .field("provider", "stub")
    .field("antennaType", "patch")
    .field("polarization", "vertical")
    .field("angularStepDeg", "0.5")
    .field("horizontalFrontAngleDeg", "12")
    .field("verticalFrontAngleDeg", "270")
    .attach("xyImage", Buffer.from("xy image"), { filename: names[0], contentType: "image/png" })
    .attach("xzImage", Buffer.from("xz image"), { filename: names[1], contentType: "image/png" });
}

describe("POST /api/reconstruction/patent", () => {
  it("forwards both role-specific images and persists one patent session", async () => {
    const context = await makeContext();

    const response = await patentRequest(context.app).expect(201);

    expect(response.body.reconstructionMethod).toBe("patent");
    expect(response.body.plane).toBe("XZ");
    expect(response.body.views.map((view: { plane: string }) => view.plane)).toEqual(["XY", "XZ"]);
    expect(await readdir(context.sessionsDirectory)).toHaveLength(1);
    const captured = JSON.parse(await readFile(context.capturePath, "utf8"));
    expect(captured.request).toMatchObject({
      xyImagePath: expect.stringMatching(/xy-input\.png$/),
      xzImagePath: expect.stringMatching(/xz-input\.png$/),
      plane: "XZ",
      reconstructionMethod: "patent",
      provider: "stub",
      antennaType: "patch",
      polarization: "vertical",
      angularStepDeg: 0.5,
      horizontalFrontAngleDeg: 12,
      verticalFrontAngleDeg: 270,
    });
    expect(captured.exists).toEqual([true, true]);
    expect(captured.request.xyImagePath).not.toBe(captured.request.xzImagePath);
    await expect(readdir(context.temporaryDirectory)).resolves.toEqual(["stub.js"]);
  });

  it("uses MIME-derived extensions rather than client filenames", async () => {
    const context = await makeContext();
    await request(context.app)
      .post("/api/reconstruction/patent")
      .field("provider", "stub")
      .attach("xyImage", Buffer.from("jpeg"), { filename: "misleading.png", contentType: "image/jpeg" })
      .attach("xzImage", Buffer.from("webp"), { filename: "path\\same.png", contentType: "image/webp" })
      .expect(201);
    const { request: forwarded } = JSON.parse(await readFile(context.capturePath, "utf8"));
    expect(forwarded.xyImagePath).toMatch(/xy-input\.jpg$/);
    expect(forwarded.xzImagePath).toMatch(/xz-input\.webp$/);
  });

  it.each([
    ["missing XY", (app: ReturnType<typeof createApp>) => request(app).post("/api/reconstruction/patent").field("provider", "stub").attach("xzImage", Buffer.from("x"), { filename: "x.png", contentType: "image/png" })],
    ["missing XZ", (app: ReturnType<typeof createApp>) => request(app).post("/api/reconstruction/patent").field("provider", "stub").attach("xyImage", Buffer.from("x"), { filename: "x.png", contentType: "image/png" })],
    ["unsupported MIME", (app: ReturnType<typeof createApp>) => request(app).post("/api/reconstruction/patent").field("provider", "stub").attach("xyImage", Buffer.from("x"), { filename: "x.txt", contentType: "text/plain" }).attach("xzImage", Buffer.from("x"), { filename: "x.png", contentType: "image/png" })],
  ])("rejects %s before Python starts", async (_label, build) => {
    const context = await makeContext();
    const response = await build(context.app);
    expect(response.status).toBe(400);
    await expect(readFile(context.capturePath, "utf8")).rejects.toThrow();
    await expect(readdir(context.sessionsDirectory)).resolves.toEqual([]);
  });

  it("rejects a file larger than the configured per-file upload limit", async () => {
    const context = await makeContext();
    const response = await request(context.app)
      .post("/api/reconstruction/patent")
      .field("provider", "stub")
      .attach("xyImage", Buffer.alloc(33), { filename: "large.png", contentType: "image/png" })
      .attach("xzImage", Buffer.from("x"), { filename: "x.png", contentType: "image/png" });
    expect(response.status).toBe(413);
    await expect(readdir(context.sessionsDirectory)).resolves.toEqual([]);
  });

  it("rejects a missing provider before starting Python", async () => {
    const context = await makeContext();
    const response = await request(context.app)
      .post("/api/reconstruction/patent")
      .attach("xyImage", Buffer.from("x"), { filename: "x.png", contentType: "image/png" })
      .attach("xzImage", Buffer.from("x"), { filename: "x.png", contentType: "image/png" });
    expect(response.status).toBe(400);
    await expect(readFile(context.capturePath, "utf8")).rejects.toThrow();
  });

  it.each([
    ["invalid horizontal angle", "horizontalFrontAngleDeg", "360"],
    ["non-finite vertical angle", "verticalFrontAngleDeg", "Infinity"],
    ["unsupported angular step", "angularStepDeg", "0.3"],
  ])("rejects %s", async (_label, field, value) => {
    const context = await makeContext();
    const call = patentRequest(context.app);
    call.field(field, value);
    const response = await call;
    expect(response.status).toBe(400);
    await expect(readdir(context.sessionsDirectory)).resolves.toEqual([]);
    expect(response.body.error).toBeTruthy();
  });

  it("returns the extraction role from Python and cleans request uploads", async () => {
    const context = await makeContext({ fail: true });
    const response = await patentRequest(context.app);
    expect(response.status).toBe(502);
    expect(response.body.error).toContain("XY extraction failed");
    await expect(readdir(context.sessionsDirectory)).resolves.toEqual([]);
    await expect(readdir(context.temporaryDirectory)).resolves.toEqual(["stub.js"]);
  });

  it("isolates concurrent request directories", async () => {
    const context = await makeContext();
    const responses = await Promise.all([patentRequest(context.app), patentRequest(context.app)]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect(await readdir(context.sessionsDirectory)).toHaveLength(2);
    const leftovers = await readdir(context.temporaryDirectory);
    expect(leftovers).toEqual(["stub.js"]);
  });
});
