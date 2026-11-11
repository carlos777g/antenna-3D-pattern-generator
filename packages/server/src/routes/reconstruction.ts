import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import express, { type RequestHandler, type Router } from "express";
import multer from "multer";
import { validatePattern3d } from "schema";
import {
  PythonProcessError,
  PythonTimeoutError,
  runPythonRequest,
} from "../services/pythonRunner.js";
import { loadSession, saveSession } from "../services/sessionStore.js";
import type { AppOptions, PythonRequest } from "../types.js";

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SUPPORTED_ANGULAR_STEPS = [1, 0.5, 0.2] as const;

const IMAGE_MIME_TYPES = new Set([
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function uploadMiddleware(limit: number): RequestHandler {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: limit, files: 1, fields: 8, parts: 9 },
    fileFilter: (_request, file, callback) => {
      if (IMAGE_MIME_TYPES.has(file.mimetype)) {
        callback(null, true);
        return;
      }
      callback(new multer.MulterError("LIMIT_UNEXPECTED_FILE", file.fieldname));
    },
  }).single("image");
}

function requiredField(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new RequestError(400, `${name} is required`);
  }
  return value;
}

function angularStepField(value: unknown): (typeof SUPPORTED_ANGULAR_STEPS)[number] {
  if (value === undefined) return 1;
  if (typeof value !== "string" || !value.trim()) {
    throw new RequestError(400, "angularStepDeg must be one of 1, 0.5, or 0.2");
  }
  const parsed = Number(value);
  if (!SUPPORTED_ANGULAR_STEPS.some((step) => step === parsed)) {
    throw new RequestError(400, "angularStepDeg must be one of 1, 0.5, or 0.2");
  }
  return parsed as (typeof SUPPORTED_ANGULAR_STEPS)[number];
}

class RequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "RequestError";
  }
}

export interface ApiSessionResponse {
  sessionId: string;
  schemaVersion: 1;
  sourceType: "image" | "analytic";
  plane: "XY" | "XZ" | "YZ";
  metadata: {
    provider: string | null;
    antennaType: string | null;
    polarization: string | null;
  };
  reconstructionMethod: "revolution" | "patent" | null;
  views: unknown[];
  pattern3d?: unknown;
  diagnostics?: unknown;
  computed: {
    directivityDb: number | null;
    efficiency: number | null;
  };
}

export function createReconstructionRouter(options: AppOptions): Router {
  const router = express.Router();
  const upload = uploadMiddleware(options.limits.uploadBytes);

  router.post("/reconstruction", upload, async (request, response) => {
    let jobDirectory: string | undefined;
    const sessionId = randomUUID();
    try {
      const provider = requiredField(request.body.provider, "provider");
      const plane = requiredField(request.body.plane, "plane");
      const reconstructionMethod = requiredField(
        request.body.reconstructionMethod,
        "reconstructionMethod",
      );
      const angularStepDeg = angularStepField(request.body.angularStepDeg);
      if (reconstructionMethod !== "revolution") {
        throw new RequestError(422, "only revolution is supported");
      }
      if (plane !== "XZ" && plane !== "YZ") {
        throw new RequestError(422, "revolution requires a vertical XZ or YZ plane");
      }
      if (!request.file) {
        throw new RequestError(400, "image is required");
      }

      jobDirectory = join(options.temporaryDirectory, sessionId);
      await mkdir(jobDirectory, { recursive: true });
      const imagePath = join(jobDirectory, "input-image");
      await writeFile(imagePath, request.file.buffer);
      const pythonRequest: PythonRequest = {
        imagePath,
        provider,
        antennaType: typeof request.body.antennaType === "string"
          ? request.body.antennaType
          : undefined,
        polarization: typeof request.body.polarization === "string"
          ? request.body.polarization
          : undefined,
        plane: plane as "XZ" | "YZ",
        reconstructionMethod,
        angularStepDeg,
        outputDir: jobDirectory,
      };
      const document = await runPythonRequest(pythonRequest, {
        pythonExecutable: options.pythonExecutable,
        pythonEntryPoint: options.pythonEntryPoint,
        timeoutMs: options.limits.pythonTimeoutMs,
        maxOutputBytes: options.limits.pythonOutputBytes,
        cwd: options.pythonWorkingDirectory,
      });
      if (!document.pattern3d) {
        throw new PythonProcessError("Python response did not contain pattern3d");
      }
      validatePattern3d(document.pattern3d);
      await saveSession(options.sessionsDirectory, sessionId, document);
      const result: ApiSessionResponse = { sessionId, ...document };
      await rm(jobDirectory, { recursive: true, force: true });
      jobDirectory = undefined;
      response.status(201).json(result);
    } catch (error) {
      if (jobDirectory) {
        await rm(jobDirectory, { recursive: true, force: true });
        jobDirectory = undefined;
      }
      if (error instanceof RequestError) {
        response.status(error.status).json({ error: error.message });
      } else if (error instanceof PythonTimeoutError) {
        response.status(504).json({ error: error.message });
      } else if (error instanceof PythonProcessError) {
        response.status(502).json({ error: error.message });
      } else {
        response.status(500).json({ error: "reconstruction failed" });
      }
    } finally {
      if (jobDirectory) {
        await rm(jobDirectory, { recursive: true, force: true });
      }
    }
  });

  router.get("/sessions/:id", async (request, response) => {
    if (!SESSION_ID.test(request.params.id)) {
      response.status(400).json({ error: "invalid session id" });
      return;
    }
    const document = await loadSession(options.sessionsDirectory, request.params.id);
    if (!document) {
      response.status(404).json({ error: "session not found" });
      return;
    }
    const result: ApiSessionResponse = { sessionId: request.params.id, ...document };
    response.status(200).json(result);
  });

  return router;
}
