import express, { type Express, type RequestHandler } from "express";
import multer from "multer";
import type { AppOptions } from "./types.js";

export type { AppOptions } from "./types.js";

function validateFields(
  method: unknown,
  plane: unknown,
): { status: number; message: string } | null {
  if (method !== "revolution") {
    return { status: 422, message: "only revolution is supported" };
  }
  if (plane !== "XZ" && plane !== "YZ") {
    return { status: 422, message: "revolution requires a vertical XZ or YZ plane" };
  }
  return null;
}

function uploadMiddleware(limit: number): RequestHandler {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: limit, files: 1, fields: 8, parts: 9 },
  }).single("image");
}

export function createApp(options: AppOptions): Express {
  const app = express();
  app.use(express.json({ limit: options.limits.pythonOutputBytes }));

  app.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });

  app.get("/api/sessions/:id", (request, response) => {
    if (!/^[0-9a-f-]{36}$/i.test(request.params.id)) {
      response.status(400).json({ error: "invalid session id" });
      return;
    }
    response.status(404).json({ error: "session not found" });
  });

  app.post(
    "/api/reconstruction",
    uploadMiddleware(options.limits.uploadBytes),
    (request, response) => {
      const validation = validateFields(
        request.body.reconstructionMethod,
        request.body.plane,
      );
      if (validation) {
        response.status(validation.status).json({ error: validation.message });
        return;
      }
      if (!request.file) {
        response.status(400).json({ error: "image is required" });
        return;
      }
      response.status(501).json({ error: "reconstruction route not implemented" });
    },
  );

  app.use((error: unknown, _request: express.Request, response: express.Response, next: express.NextFunction) => {
    if (error instanceof multer.MulterError) {
      response.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
        error: error.code,
      });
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
