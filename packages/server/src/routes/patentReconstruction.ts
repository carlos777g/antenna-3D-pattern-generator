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
import { saveSession } from "../services/sessionStore.js";
import type { AppOptions, PythonRequest } from "../types.js";
import type { ApiSessionResponse } from "./reconstruction.js";

const ANGULAR_STEPS = [1, 0.5, 0.2] as const;
const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/gif": ".gif",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "RequestError";
  }
}

function patentUpload(limit: number): RequestHandler {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: limit, files: 2, fields: 8, parts: 10 },
    fileFilter: (_request, file, callback) => {
      if (Object.hasOwn(IMAGE_EXTENSIONS, file.mimetype)) callback(null, true);
      else callback(new multer.MulterError("LIMIT_UNEXPECTED_FILE", file.fieldname));
    },
  }).fields([
    { name: "xyImage", maxCount: 1 },
    { name: "xzImage", maxCount: 1 },
  ]);
}

function requiredString(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new RequestError(400, `${name} is required`);
  }
  return value.trim();
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function angularStep(value: unknown): (typeof ANGULAR_STEPS)[number] {
  if (value === undefined) return 1;
  if (typeof value !== "string" || !ANGULAR_STEPS.some((step) => step === Number(value))) {
    throw new RequestError(400, "angularStepDeg must be one of 1, 0.5, or 0.2");
  }
  return Number(value) as (typeof ANGULAR_STEPS)[number];
}

function frontAngle(value: unknown, name: string): number {
  if (value === undefined) return 0;
  if (typeof value !== "string" || value.trim() === "") {
    throw new RequestError(400, `${name} must be a finite number in [0, 360)`);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed >= 360) {
    throw new RequestError(400, `${name} must be a finite number in [0, 360)`);
  }
  return parsed;
}

function uploadedFile(
  files: Record<string, Express.Multer.File[]> | undefined,
  field: "xyImage" | "xzImage",
): Express.Multer.File {
  const file = files?.[field]?.[0];
  if (!file) throw new RequestError(400, `${field} is required`);
  return file;
}

export function createPatentReconstructionRouter(options: AppOptions): Router {
  const router = express.Router();

  router.post("/reconstruction/patent", patentUpload(options.limits.uploadBytes), async (request, response) => {
    let jobDirectory: string | undefined;
    const sessionId = randomUUID();
    try {
      const files = request.files as Record<string, Express.Multer.File[]> | undefined;
      const xyImage = uploadedFile(files, "xyImage");
      const xzImage = uploadedFile(files, "xzImage");
      const provider = requiredString(request.body.provider, "provider");
      const angularStepDeg = angularStep(request.body.angularStepDeg);
      const horizontalFrontAngleDeg = frontAngle(
        request.body.horizontalFrontAngleDeg,
        "horizontalFrontAngleDeg",
      );
      const verticalFrontAngleDeg = frontAngle(
        request.body.verticalFrontAngleDeg,
        "verticalFrontAngleDeg",
      );

      jobDirectory = join(options.temporaryDirectory, sessionId);
      await mkdir(jobDirectory, { recursive: true });
      const xyImagePath = join(jobDirectory, `xy-input${IMAGE_EXTENSIONS[xyImage.mimetype]}`);
      const xzImagePath = join(jobDirectory, `xz-input${IMAGE_EXTENSIONS[xzImage.mimetype]}`);
      await Promise.all([
        writeFile(xyImagePath, xyImage.buffer),
        writeFile(xzImagePath, xzImage.buffer),
      ]);

      const pythonRequest: PythonRequest = {
        xyImagePath,
        xzImagePath,
        provider,
        plane: "XZ",
        reconstructionMethod: "patent",
        horizontalFrontAngleDeg,
        verticalFrontAngleDeg,
        antennaType: optionalString(request.body.antennaType),
        polarization: optionalString(request.body.polarization),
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
      if (!document.pattern3d) throw new PythonProcessError("Python response did not contain pattern3d");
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
      if (error instanceof RequestError) response.status(error.status).json({ error: error.message });
      else if (error instanceof PythonTimeoutError) response.status(504).json({ error: error.message });
      else if (error instanceof PythonProcessError) response.status(502).json({ error: error.message });
      else response.status(500).json({ error: "patent reconstruction failed" });
    } finally {
      if (jobDirectory) await rm(jobDirectory, { recursive: true, force: true });
    }
  });

  return router;
}
