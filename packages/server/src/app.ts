import express, { type Express } from "express";
import multer from "multer";
import type { AppOptions } from "./types.js";
import { createReconstructionRouter } from "./routes/reconstruction.js";
import { createJsonReconstructionRouter } from "./routes/jsonReconstruction.js";
import { createPatentReconstructionRouter } from "./routes/patentReconstruction.js";
import { createAnalyticalPatternRouter } from "./routes/analyticalPattern.js";

export type { AppOptions } from "./types.js";

export function createApp(options: AppOptions): Express {
  const app = express();
  app.use(express.json({ limit: options.limits.pythonOutputBytes }));

  app.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });

  app.use("/api", createReconstructionRouter(options));
  app.use("/api", createPatentReconstructionRouter(options));
  app.use("/api", createAnalyticalPatternRouter(options));
  if (options.enableJsonReconstruction === true) {
    app.use("/api", createJsonReconstructionRouter(options));
  }

  app.use((error: unknown, _request: express.Request, response: express.Response, next: express.NextFunction) => {
    if (error instanceof multer.MulterError) {
      response.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
        error: error.code,
      });
      return;
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "type" in error &&
      error.type === "entity.parse.failed"
    ) {
      response.status(400).json({ error: "invalid JSON request body" });
      return;
    }
    if (error) {
      response.status(500).json({ error: "request failed" });
      return;
    }
    next();
  });

  return app;
}
