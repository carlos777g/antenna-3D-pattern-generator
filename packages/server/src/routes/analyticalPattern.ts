import express, { type Router } from "express";
import {
  AnalyticalPatternValidationError,
  validateAnalyticalPattern,
  type AnalyticalPatternRequest,
  type AnalyticalQuantity,
} from "schema";
import {
  PythonAnalyticalError,
  PythonProcessError,
  PythonTimeoutError,
  runPythonAnalyticalRequest,
} from "../services/pythonRunner.js";
import type { AppOptions, PythonRunnerOptions } from "../types.js";

const ALLOWED_FIELDS = new Set([
  "expression",
  "quantity",
  "dynamic_range_db",
  "theta_steps",
  "phi_steps",
  "linear_scale",
]);

class AnalyticalRequestError extends Error {
  constructor(
    public readonly code: "INVALID_REQUEST" | "EMPTY" | "TOO_LONG",
    message: string,
  ) {
    super(message);
    this.name = "AnalyticalRequestError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new AnalyticalRequestError("INVALID_REQUEST", `${name} must be a finite number`);
  }
  return value;
}

function integerInRange(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new AnalyticalRequestError(
      "INVALID_REQUEST",
      `${name} must be an integer in [${min}, ${max}]`,
    );
  }
  return value;
}

function parseAnalyticalRequest(value: unknown): AnalyticalPatternRequest {
  if (!isRecord(value)) {
    throw new AnalyticalRequestError("INVALID_REQUEST", "request body must be an object");
  }
  for (const field of Object.keys(value)) {
    if (!ALLOWED_FIELDS.has(field)) {
      throw new AnalyticalRequestError("INVALID_REQUEST", `unknown request field: ${field}`);
    }
  }

  const expression = value.expression;
  if (typeof expression !== "string") {
    throw new AnalyticalRequestError("INVALID_REQUEST", "expression must be a string");
  }
  if (!expression.trim()) {
    throw new AnalyticalRequestError("EMPTY", "expression must not be empty");
  }
  if (expression.length > 500) {
    throw new AnalyticalRequestError("TOO_LONG", "expression exceeds 500 characters");
  }

  const quantity = value.quantity;
  if (quantity !== "field" && quantity !== "power" && quantity !== "dB") {
    throw new AnalyticalRequestError("INVALID_REQUEST", "quantity must be field, power, or dB");
  }

  const dynamicRangeDb = finiteNumber(
    value.dynamic_range_db === undefined ? 40 : value.dynamic_range_db,
    "dynamic_range_db",
  );
  if (dynamicRangeDb < 10 || dynamicRangeDb > 120) {
    throw new AnalyticalRequestError("INVALID_REQUEST", "dynamic_range_db must be in [10, 120]");
  }
  const thetaSteps = integerInRange(
    value.theta_steps === undefined ? 90 : value.theta_steps,
    "theta_steps",
    8,
    360,
  );
  const phiSteps = integerInRange(
    value.phi_steps === undefined ? 180 : value.phi_steps,
    "phi_steps",
    8,
    720,
  );
  const linearScale = value.linear_scale === undefined ? false : value.linear_scale;
  if (typeof linearScale !== "boolean") {
    throw new AnalyticalRequestError("INVALID_REQUEST", "linear_scale must be a boolean");
  }

  return {
    expression,
    quantity: quantity as AnalyticalQuantity,
    dynamic_range_db: dynamicRangeDb,
    theta_steps: thetaSteps,
    phi_steps: phiSteps,
    linear_scale: linearScale,
  };
}

function runnerOptions(options: AppOptions): PythonRunnerOptions {
  return {
    pythonExecutable: options.pythonExecutable,
    pythonEntryPoint: options.pythonEntryPoint,
    timeoutMs: options.limits.pythonTimeoutMs,
    maxOutputBytes: options.limits.pythonOutputBytes,
    cwd: options.pythonWorkingDirectory,
  };
}

export function createAnalyticalPatternRouter(options: AppOptions): Router {
  const router = express.Router();

  router.post("/pattern/analytical", async (request, response) => {
    try {
      const analyticalRequest = parseAnalyticalRequest(request.body);
      const result = await runPythonAnalyticalRequest(
        { operation: "analyticalPattern", ...analyticalRequest },
        runnerOptions(options),
      );
      validateAnalyticalPattern(result);
      response.status(200).json(result);
    } catch (error) {
      if (error instanceof AnalyticalRequestError || error instanceof PythonAnalyticalError) {
        response.status(422).json({
          code: error.code,
          message: error.message,
          position: error instanceof PythonAnalyticalError ? error.position : null,
        });
      } else if (error instanceof PythonTimeoutError) {
        response.status(504).json({ error: "analytical pattern service timed out" });
      } else if (error instanceof PythonProcessError || error instanceof AnalyticalPatternValidationError) {
        response.status(502).json({ error: "analytical pattern service failed" });
      } else {
        response.status(500).json({ error: "analytical pattern request failed" });
      }
    }
  });

  return router;
}
