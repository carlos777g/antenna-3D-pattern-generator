import {
  validateAnalyticalPattern,
  type AnalyticalPatternErrorCode,
  type AnalyticalPatternErrorPayload,
  type AnalyticalPatternRequest,
  type AnalyticalPatternResponse,
} from "schema";

const ERROR_CODES = new Set<AnalyticalPatternErrorCode>([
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

export class AnalyticalPatternApiError extends Error {
  constructor(
    public readonly code: AnalyticalPatternErrorCode,
    message: string,
    public readonly position: number | null,
  ) {
    super(message);
    this.name = "AnalyticalPatternApiError";
  }
}

function isErrorPayload(value: unknown): value is AnalyticalPatternErrorPayload {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.code === "string" && ERROR_CODES.has(record.code as AnalyticalPatternErrorCode) &&
    typeof record.message === "string" &&
    (record.position === null ||
      (typeof record.position === "number" && Number.isInteger(record.position) && record.position >= 0))
  );
}

export async function submitAnalyticalPattern(
  request: AnalyticalPatternRequest,
  signal: AbortSignal,
): Promise<AnalyticalPatternResponse> {
  const response = await fetch("/api/pattern/analytical", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok) {
    if (response.status === 422) {
      try {
        const payload: unknown = await response.json();
        if (isErrorPayload(payload)) {
          throw new AnalyticalPatternApiError(
            payload.code,
            payload.message,
            payload.position,
          );
        }
      } catch (error) {
        if (error instanceof AnalyticalPatternApiError) throw error;
        // Keep the status-based message for malformed error JSON.
      }
    }
    throw new Error(`Analytical pattern request failed: ${response.status}`);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Analytical pattern response is not valid JSON");
  }
  validateAnalyticalPattern(payload);
  return payload;
}
