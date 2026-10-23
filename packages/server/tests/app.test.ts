import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp, type AppOptions } from "../src/app.js";

function appOptions(sessionsDirectory: string): AppOptions {
  return {
    pythonExecutable: "python",
    pythonEntryPoint: "main.py",
    sessionsDirectory,
    temporaryDirectory: sessionsDirectory,
    limits: {
      uploadBytes: 1024 * 1024,
      pythonOutputBytes: 1024 * 1024,
      pythonTimeoutMs: 1000,
    },
  };
}

describe("reconstruction app", () => {
  it("creates a health endpoint without starting a listener", async () => {
    const app = createApp(appOptions("/tmp/antenna-test-sessions"));

    const response = await request(app).get("/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });

  it("rejects a session id that could escape the sessions directory", async () => {
    const app = createApp(appOptions("/tmp/antenna-test-sessions"));

    const response = await request(app).get("/api/sessions/../../etc/passwd");

    expect([400, 404]).toContain(response.status);
  });

  it("rejects an unsupported reconstruction method", async () => {
    const app = createApp(appOptions("/tmp/antenna-test-sessions"));

    const response = await request(app)
      .post("/api/reconstruction")
      .field("provider", "stub")
      .field("reconstructionMethod", "patent")
      .field("plane", "XZ")
      .attach("image", Buffer.from("fake png"), {
        filename: "input.png",
        contentType: "image/png",
      });

    expect(response.status).toBe(422);
  });

  it("rejects a horizontal revolution plane", async () => {
    const app = createApp(appOptions("/tmp/antenna-test-sessions"));

    const response = await request(app)
      .post("/api/reconstruction")
      .field("provider", "stub")
      .field("reconstructionMethod", "revolution")
      .field("plane", "XY")
      .attach("image", Buffer.from("fake png"), {
        filename: "input.png",
        contentType: "image/png",
      });

    expect(response.status).toBe(422);
  });
});
