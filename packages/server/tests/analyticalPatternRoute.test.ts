import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";

async function makeContext(
  mode: "success" | "analytic-error" | "process-error" | "timeout" = "success",
  timeoutMs = 1000,
) {
  const directory = await mkdtemp(join(tmpdir(), "antenna-analytic-api-"));
  const entryPoint = join(directory, "stub.js");
  const receivedPath = join(directory, "received.json");
  const source = mode === "timeout"
    ? `process.stdin.resume(); setInterval(() => {}, 1000);`
    : `let input = "";
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  require("node:fs").writeFileSync(${JSON.stringify(receivedPath)}, input);
  if (${JSON.stringify(mode)} === "analytic-error") {
    process.stdout.write(JSON.stringify({ error: { code: "UNKNOWN_FUNCTION", message: "unknown function: unsafe", position: 0 } }));
    process.exit(2);
  }
  if (${JSON.stringify(mode)} === "process-error") {
    process.stderr.write("private subprocess details");
    process.exit(7);
  }
  const parsed = JSON.parse(input);
  const length = ((parsed.theta_steps ?? 90) - 1) * (parsed.phi_steps ?? 180);
  process.stdout.write(JSON.stringify({
    theta_steps: parsed.theta_steps ?? 90,
    phi_steps: parsed.phi_steps ?? 180,
    radii: Array(length).fill(1),
    level_db: Array(length).fill(0),
    pole_north_radius: 1,
    pole_south_radius: 1,
    invalid_sample_count: 0,
    max_value: 1
  }));
});`;
  await writeFile(entryPoint, source, "utf8");
  const app = createApp({
    pythonExecutable: process.execPath,
    pythonEntryPoint: entryPoint,
    sessionsDirectory: join(directory, "sessions"),
    temporaryDirectory: join(directory, "temporary"),
    limits: {
      uploadBytes: 1024 * 1024,
      pythonOutputBytes: 4 * 1024 * 1024,
      pythonTimeoutMs: timeoutMs,
    },
  });
  return { app, receivedPath };
}

const validBody = {
  expression: "sin(theta)",
  quantity: "field",
};

describe("POST /api/pattern/analytical", () => {
  it("returns 400 for malformed JSON before spawning Python", async () => {
    const context = await makeContext();

    const response = await request(context.app)
      .post("/api/pattern/analytical")
      .set("Content-Type", "application/json")
      .send('{"expression":');

    expect(response.status).toBe(400);
    await expect(readFile(context.receivedPath)).rejects.toThrow();
  });

  it("delegates a normalized request and returns the analytic response", async () => {
    const context = await makeContext();

    const response = await request(context.app)
      .post("/api/pattern/analytical")
      .send({ ...validBody, theta_steps: 8, phi_steps: 9, linear_scale: true });

    expect(response.status).toBe(200);
    expect(response.body.radii).toHaveLength(7 * 9);
    expect(response.body).toMatchObject({ theta_steps: 8, phi_steps: 9, max_value: 1 });
    const forwarded = JSON.parse(await readFile(context.receivedPath, "utf8")) as unknown;
    expect(forwarded).toEqual({
      operation: "analyticalPattern",
      expression: "sin(theta)",
      quantity: "field",
      dynamic_range_db: 40,
      theta_steps: 8,
      phi_steps: 9,
      linear_scale: true,
    });
  });

  it("applies documented defaults before forwarding", async () => {
    const context = await makeContext();

    const response = await request(context.app)
      .post("/api/pattern/analytical")
      .send(validBody);

    expect(response.status).toBe(200);
    expect(response.body.radii).toHaveLength(89 * 180);
    const forwarded = JSON.parse(await readFile(context.receivedPath, "utf8")) as unknown;
    expect(forwarded).toEqual({
      operation: "analyticalPattern",
      expression: "sin(theta)",
      quantity: "field",
      dynamic_range_db: 40,
      theta_steps: 90,
      phi_steps: 180,
      linear_scale: false,
    });
  });

  it.each([
    [{ ...validBody, quantity: "power", dynamic_range_db: 10, theta_steps: 8, phi_steps: 8 }, 8, 8],
    [{ ...validBody, quantity: "dB", dynamic_range_db: 120, theta_steps: 360, phi_steps: 720 }, 360, 720],
  ])("accepts inclusive angular and dynamic-range bounds", async (body, thetaSteps, phiSteps) => {
    const context = await makeContext();

    const response = await request(context.app)
      .post("/api/pattern/analytical")
      .send(body);

    expect(response.status).toBe(200);
    expect(response.body.theta_steps).toBe(thetaSteps);
    expect(response.body.phi_steps).toBe(phiSteps);
  });

  it.each([
    [{ ...validBody, expression: "" }, "EMPTY"],
    [{ ...validBody, expression: null }, "INVALID_REQUEST"],
    [{ ...validBody, expression: "x".repeat(501) }, "TOO_LONG"],
    [{ ...validBody, quantity: "voltage" }, "INVALID_REQUEST"],
    [{ ...validBody, unknown: 1 }, "INVALID_REQUEST"],
    [{ ...validBody, dynamic_range_db: 9 }, "INVALID_REQUEST"],
    [{ ...validBody, dynamic_range_db: 121 }, "INVALID_REQUEST"],
    [{ ...validBody, dynamic_range_db: null }, "INVALID_REQUEST"],
    [{ ...validBody, theta_steps: 7 }, "INVALID_REQUEST"],
    [{ ...validBody, theta_steps: 361 }, "INVALID_REQUEST"],
    [{ ...validBody, phi_steps: 7 }, "INVALID_REQUEST"],
    [{ ...validBody, phi_steps: 721 }, "INVALID_REQUEST"],
    [{ ...validBody, linear_scale: 1 }, "INVALID_REQUEST"],
    [{ ...validBody, linear_scale: null }, "INVALID_REQUEST"],
  ])("rejects invalid request %j with %s", async (body, code) => {
    const context = await makeContext();

    const response = await request(context.app)
      .post("/api/pattern/analytical")
      .send(body);

    expect(response.status).toBe(422);
    expect(response.body.code).toBe(code);
    await expect(readFile(context.receivedPath)).rejects.toThrow();
  });

  it("preserves structured Python expression errors as HTTP 422", async () => {
    const context = await makeContext("analytic-error");

    const response = await request(context.app)
      .post("/api/pattern/analytical")
      .send(validBody);

    expect(response.status).toBe(422);
    expect(response.body).toEqual({
      code: "UNKNOWN_FUNCTION",
      message: "unknown function: unsafe",
      position: 0,
    });
  });

  it("hides subprocess details behind a gateway error", async () => {
    const context = await makeContext("process-error");

    const response = await request(context.app)
      .post("/api/pattern/analytical")
      .send(validBody);

    expect(response.status).toBe(502);
    expect(JSON.stringify(response.body)).not.toContain("private subprocess details");
  });

  it("maps a Python timeout to HTTP 504", async () => {
    const context = await makeContext("timeout", 50);

    const response = await request(context.app)
      .post("/api/pattern/analytical")
      .send(validBody);

    expect(response.status).toBe(504);
  });
});
