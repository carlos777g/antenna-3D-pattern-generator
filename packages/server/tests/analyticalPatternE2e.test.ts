import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";

const serviceDirectory = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../python/reconstruction-service");
const app = createApp({
  pythonExecutable: process.env.PYTHON_EXECUTABLE ?? "python",
  pythonEntryPoint: resolve(serviceDirectory, "main.py"),
  pythonWorkingDirectory: serviceDirectory,
  sessionsDirectory: resolve(serviceDirectory, "../../data/sessions"),
  temporaryDirectory: resolve(serviceDirectory, "../../data/tmp"),
  limits: {
    uploadBytes: 10 * 1024 * 1024,
    pythonOutputBytes: 8 * 1024 * 1024,
    pythonTimeoutMs: 10_000,
  },
});

describe("analytical pattern Express-to-Python integration", () => {
  it("samples sin(theta) through the real Python CLI and returns the exact grid", async () => {
    const response = await request(app)
      .post("/api/pattern/analytical")
      .send({
        expression: "sin(theta)",
        quantity: "field",
        theta_steps: 8,
        phi_steps: 9,
        linear_scale: true,
      });

    expect(response.status).toBe(200);
    expect(response.body.theta_steps).toBe(8);
    expect(response.body.phi_steps).toBe(9);
    expect(response.body.radii).toHaveLength((8 - 1) * 9);
    expect(response.body.level_db).toHaveLength((8 - 1) * 9);
    expect(response.body.radii.every(Number.isFinite)).toBe(true);
    expect(response.body.level_db.every(Number.isFinite)).toBe(true);
    expect(Math.max(...response.body.radii)).toBeCloseTo(1, 6);
    expect(Math.max(...response.body.level_db)).toBeCloseTo(0, 6);
  });

  it("rejects arbitrary function access with a structured error and no traceback", async () => {
    const response = await request(app)
      .post("/api/pattern/analytical")
      .send({
        expression: "__import__('os')",
        quantity: "field",
        theta_steps: 8,
        phi_steps: 8,
      });

    expect(response.status).toBe(422);
    expect(response.body).toEqual({
      code: "UNKNOWN_FUNCTION",
      message: "unknown function: __import__",
      position: 0,
    });
    expect(JSON.stringify(response.body)).not.toMatch(/Traceback|File ".*\.py"/);
  });

  it("rejects a bare function name through the structured expression error path", async () => {
    const response = await request(app)
      .post("/api/pattern/analytical")
      .send({
        expression: "sin",
        quantity: "field",
        theta_steps: 8,
        phi_steps: 8,
      });

    expect(response.status).toBe(422);
    expect(response.body).toEqual({
      code: "FORBIDDEN_NODE",
      message: "function names must be called",
      position: 0,
    });
    expect(JSON.stringify(response.body)).not.toMatch(/Traceback|RuntimeError/);
  });
});
