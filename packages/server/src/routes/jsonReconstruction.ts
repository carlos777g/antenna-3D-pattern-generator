import { randomUUID } from "node:crypto";
import express, { type Router } from "express";
import type {
  PatternSample,
  Plane,
  ReconstructionMethod,
  SessionDocument,
} from "schema";
import {
  PythonProcessError,
  PythonTimeoutError,
  runPythonRequest,
} from "../services/pythonRunner.js";
import { saveSession } from "../services/sessionStore.js";
import type { AppOptions, PythonRequest } from "../types.js";

const ANGULAR_STEPS = [1, 0.5, 0.2] as const;

class JsonRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "JsonRequestError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseAngularStep(value: unknown): (typeof ANGULAR_STEPS)[number] {
  if (value === undefined) return 1;
  if (typeof value !== "number" || !ANGULAR_STEPS.includes(value as (typeof ANGULAR_STEPS)[number])) {
    throw new JsonRequestError(400, "angularStepDeg must be one of 1, 0.5, or 0.2");
  }
  return value as (typeof ANGULAR_STEPS)[number];
}

function parseReconstructionMethod(value: unknown): ReconstructionMethod {
  if (value === undefined || value === null) return "revolution";
  if (value !== "revolution" && value !== "patent") {
    throw new JsonRequestError(422, "reconstructionMethod must be revolution or patent");
  }
  return value;
}

function parseFrontAngle(value: unknown, plane: Plane): number {
  if (value === undefined) return 0;
  if (
    typeof value !== "number" || !Number.isFinite(value) ||
    value < 0 || value >= 360
  ) {
    throw new JsonRequestError(400, `${plane} frontAngleDeg must be finite in [0, 360)`);
  }
  return value;
}

function parsePattern(value: unknown, plane: Plane): PatternSample[] {
  if (!Array.isArray(value)) {
    throw new JsonRequestError(400, `${plane} pattern must be an array`);
  }
  const count = value.length;
  if (count < 2) {
    throw new JsonRequestError(400, `${plane} pattern must cover one revolution`);
  }

  return value.map((sample, index) => {
    if (!isRecord(sample)) {
      throw new JsonRequestError(400, `${plane} pattern[${index}] must be an object`);
    }
    const { angleDeg, magnitudeDb } = sample;
    const expectedAngle = (index * 360) / count;
    if (
      typeof angleDeg !== "number" || !Number.isFinite(angleDeg) ||
      angleDeg < 0 || angleDeg >= 360 || Math.abs(angleDeg - expectedAngle) > 1e-6
    ) {
      throw new JsonRequestError(400, `${plane} angles must uniformly cover 0..360 degrees`);
    }
    if (typeof magnitudeDb !== "number" || !Number.isFinite(magnitudeDb)) {
      throw new JsonRequestError(400, `${plane} pattern[${index}].magnitudeDb must be finite`);
    }
    return { angleDeg, magnitudeDb };
  });
}

function parseExtractedSession(
  value: unknown,
  reconstructionMethod: ReconstructionMethod,
): SessionDocument {
  if (!isRecord(value)) {
    throw new JsonRequestError(400, "request body must be an extracted session JSON object");
  }
  if (value.schemaVersion !== 1 || value.sourceType !== "image") {
    throw new JsonRequestError(400, "JSON input must have schemaVersion 1 and sourceType image");
  }

  const plane = value.plane;
  if (reconstructionMethod === "revolution" && plane !== "XZ" && plane !== "YZ") {
    throw new JsonRequestError(422, "revolution requires a vertical XZ or YZ plane");
  }
  if (reconstructionMethod === "patent" && plane !== "XZ") {
    throw new JsonRequestError(422, "patent requires top-level plane XZ");
  }
  const metadata = value.metadata;
  if (!isRecord(metadata)) {
    throw new JsonRequestError(400, "metadata must be an object");
  }
  for (const field of ["provider", "antennaType", "polarization"] as const) {
    if (metadata[field] !== null && typeof metadata[field] !== "string") {
      throw new JsonRequestError(400, `metadata.${field} must be a string or null`);
    }
  }

  if (!Array.isArray(value.views)) {
    throw new JsonRequestError(400, "views must be an array");
  }
  if (reconstructionMethod === "revolution" && value.views.length !== 1) {
    throw new JsonRequestError(400, "revolution JSON must contain exactly one view");
  }
  if (reconstructionMethod === "patent" && value.views.length !== 2) {
    throw new JsonRequestError(422, "patent requires exactly one XY and one XZ view");
  }

  const parsedViews: SessionDocument["views"] = [];
  const seenPlanes = new Set<Plane>();
  for (const rawView of value.views) {
    if (!isRecord(rawView) || !Array.isArray(rawView.pattern)) {
      throw new JsonRequestError(400, "each view must contain a plane and pattern array");
    }
    const viewPlane = rawView.plane;
    if (viewPlane !== "XY" && viewPlane !== "XZ" && viewPlane !== "YZ") {
      throw new JsonRequestError(400, "view plane must be XY, XZ, or YZ");
    }
    if (seenPlanes.has(viewPlane)) {
      throw new JsonRequestError(422, "patent views must have distinct planes");
    }
    seenPlanes.add(viewPlane);
    if (reconstructionMethod === "revolution" && viewPlane !== plane) {
      throw new JsonRequestError(400, "view plane must match the session plane");
    }
    parsedViews.push({
      plane: viewPlane,
      pattern: parsePattern(rawView.pattern, viewPlane),
      ...(reconstructionMethod === "patent"
        ? { frontAngleDeg: parseFrontAngle(rawView.frontAngleDeg, viewPlane) }
        : {}),
    });
  }
  if (
    reconstructionMethod === "patent" &&
    (!seenPlanes.has("XY") || !seenPlanes.has("XZ"))
  ) {
    throw new JsonRequestError(422, "patent requires exactly one XY and one XZ view");
  }

  return {
    schemaVersion: 1,
    sourceType: "image",
    plane: plane as Plane,
    metadata: {
      provider: metadata.provider as string | null,
      antennaType: metadata.antennaType as string | null,
      polarization: metadata.polarization as string | null,
    },
    reconstructionMethod: null,
    views: parsedViews,
    computed: { directivityDb: null, efficiency: null },
  };
}

export function createJsonReconstructionRouter(options: AppOptions): Router {
  const router = express.Router();

  router.post("/reconstruction/from-json", async (request, response) => {
    try {
      if (!isRecord(request.body)) {
        throw new JsonRequestError(400, "request body must be a JSON object");
      }
      const reconstructionMethod = parseReconstructionMethod(
        request.body.reconstructionMethod,
      );
      const extractedSession = parseExtractedSession(
        request.body,
        reconstructionMethod,
      );
      const angularStepDeg = parseAngularStep(request.body.angularStepDeg);
      const sessionId = randomUUID();
      const pythonRequest: PythonRequest = reconstructionMethod === "patent"
        ? {
            extractedSession,
            plane: "XZ",
            reconstructionMethod,
            angularStepDeg,
          }
        : {
            extractedSession,
            plane: extractedSession.plane as "XZ" | "YZ",
            reconstructionMethod,
            angularStepDeg,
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
      await saveSession(options.sessionsDirectory, sessionId, document);
      response.status(201).json({ sessionId, ...document });
    } catch (error) {
      if (error instanceof JsonRequestError) {
        response.status(error.status).json({ error: error.message });
      } else if (error instanceof PythonTimeoutError) {
        response.status(504).json({ error: error.message });
      } else if (error instanceof PythonProcessError) {
        response.status(502).json({ error: error.message });
      } else {
        response.status(500).json({ error: "JSON reconstruction failed" });
      }
    }
  });

  return router;
}
