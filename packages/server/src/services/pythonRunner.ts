import { spawn } from "node:child_process";
import type {
  AnalyticalPatternErrorCode,
  AnalyticalPatternRequest,
  SessionDocument,
} from "schema";
import type { PythonRequest, PythonRunnerOptions } from "../types.js";

const ANALYTICAL_ERROR_CODES = new Set<AnalyticalPatternErrorCode>([
  "INVALID_REQUEST",
  "EMPTY",
  "TOO_LONG",
  "SYNTAX",
  "FORBIDDEN_NODE",
  "UNKNOWN_SYMBOL",
  "UNKNOWN_FUNCTION",
  "TOO_COMPLEX",
  "NO_VALID_SAMPLES",
]);

export class PythonProcessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PythonProcessError";
  }
}

export class PythonTimeoutError extends PythonProcessError {
  constructor(timeoutMs: number) {
    super(`Python reconstruction timed out after ${timeoutMs}ms`);
    this.name = "PythonTimeoutError";
  }
}

export class PythonAnalyticalError extends PythonProcessError {
  constructor(
    public readonly code: AnalyticalPatternErrorCode,
    message: string,
    public readonly position: number | null,
  ) {
    super(message);
    this.name = "PythonAnalyticalError";
  }
}

function isSessionDocument(value: unknown): value is SessionDocument {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.schemaVersion === 1 &&
    (record.sourceType === "image" || record.sourceType === "analytic") &&
    typeof record.plane === "string" &&
    Array.isArray(record.views) &&
    typeof record.computed === "object" &&
    record.computed !== null
  );
}

function runPythonJsonRequest<T>(
  request: unknown,
  options: PythonRunnerOptions,
  validate: (value: unknown) => T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      options.pythonExecutable,
      [options.pythonEntryPoint, "--request-stdin"],
      {
        cwd: options.cwd,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;

    const finishReject = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      finishReject(new PythonTimeoutError(options.timeoutMs));
    }, options.timeoutMs);

    child.stdout.on("data", (chunk: Buffer | string) => {
      stdout += chunk.toString();
      if (Buffer.byteLength(stdout, "utf8") > options.maxOutputBytes) {
        child.kill("SIGTERM");
        finishReject(new PythonProcessError("Python stdout exceeded its limit"));
      }
    });
    child.stderr.on("data", (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      finishReject(new PythonProcessError(`could not start Python: ${error.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (settled || timedOut) return;
      if (code !== 0) {
        let structuredDetail: string | undefined;
        try {
          const parsed: unknown = JSON.parse(stdout);
          if (typeof parsed === "object" && parsed !== null) {
            const error = (parsed as Record<string, unknown>).error;
            if (typeof error === "object" && error !== null) {
              const record = error as Record<string, unknown>;
              const code = record.code;
              const message = record.message;
              const position = record.position;
              if (
                typeof code === "string" &&
                ANALYTICAL_ERROR_CODES.has(code as AnalyticalPatternErrorCode) &&
                typeof message === "string" &&
                (position === null ||
                  (typeof position === "number" && Number.isInteger(position) && position >= 0))
              ) {
                finishReject(
                  new PythonAnalyticalError(
                    code as AnalyticalPatternErrorCode,
                    message,
                    position,
                  ),
                );
                return;
              }
              if (typeof message === "string" && message.trim()) structuredDetail = message.trim();
            }
          }
        } catch {
          // Non-JSON stdout is not a structured protocol error; use stderr below.
        }
        if (structuredDetail) {
          finishReject(new PythonProcessError(structuredDetail));
          return;
        }
        const detail = stderr.trim();
        finishReject(
          new PythonProcessError(
            `Python process exited with code ${String(code)}${detail ? `: ${detail}` : ""}`,
          ),
        );
        return;
      }
      try {
        const parsed: unknown = JSON.parse(stdout);
        const result = validate(parsed);
        settled = true;
        resolve(result);
      } catch (error) {
        finishReject(
          new PythonProcessError(
            `Python returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
    });

    child.stdin.end(JSON.stringify(request));
  });
}

export function runPythonRequest(
  request: PythonRequest,
  options: PythonRunnerOptions,
): Promise<SessionDocument> {
  return runPythonJsonRequest(request, options, (value) => {
    if (!isSessionDocument(value)) {
      throw new Error("response is not a session document");
    }
    return value;
  });
}

export function runPythonAnalyticalRequest(
  request: AnalyticalPatternRequest & { operation: "analyticalPattern" },
  options: PythonRunnerOptions,
): Promise<unknown> {
  return runPythonJsonRequest(request, options, (value) => value);
}
