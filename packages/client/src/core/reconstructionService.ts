import { validatePattern3d, type Plane, type SessionDocument } from "schema";

export const ANGULAR_STEP_OPTIONS = [1, 0.5, 0.2] as const;
export type AngularStepDeg = (typeof ANGULAR_STEP_OPTIONS)[number];
export interface JsonReconstructionOptions {
  reconstructionMethod: "revolution" | "patent";
  horizontalFrontAngleDeg: number;
  verticalFrontAngleDeg: number;
}

interface ReconstructionInputBase {
  provider: string;
  antennaType: string;
  polarization: string;
  angularStepDeg: AngularStepDeg;
}

export type ReconstructionInput = ReconstructionInputBase & (
  | {
    image: File;
    plane: Extract<Plane, "XZ" | "YZ">;
    reconstructionMethod: "revolution";
  }
  | {
    xyImage: File;
    xzImage: File;
    reconstructionMethod: "patent";
    horizontalFrontAngleDeg: number;
    verticalFrontAngleDeg: number;
  }
);

export async function submitReconstruction(
  input: ReconstructionInput,
): Promise<SessionDocument> {
  const form = new FormData();
  form.append("provider", input.provider);
  form.append("antennaType", input.antennaType);
  form.append("polarization", input.polarization);
  form.append("reconstructionMethod", input.reconstructionMethod);
  form.append("angularStepDeg", String(input.angularStepDeg));

  let endpoint = "/api/reconstruction";
  if (input.reconstructionMethod === "revolution") {
    form.append("image", input.image);
    form.append("plane", input.plane);
  } else {
    if (
      !Number.isFinite(input.horizontalFrontAngleDeg) || input.horizontalFrontAngleDeg < 0 || input.horizontalFrontAngleDeg >= 360 ||
      !Number.isFinite(input.verticalFrontAngleDeg) || input.verticalFrontAngleDeg < 0 || input.verticalFrontAngleDeg >= 360
    ) {
      throw new Error("Patent front angles must be finite values in [0, 360)");
    }
    form.append("xyImage", input.xyImage);
    form.append("xzImage", input.xzImage);
    form.append("plane", "XZ");
    form.append("horizontalFrontAngleDeg", String(input.horizontalFrontAngleDeg));
    form.append("verticalFrontAngleDeg", String(input.verticalFrontAngleDeg));
    endpoint = "/api/reconstruction/patent";
  }

  const response = await fetch(endpoint, {
    method: "POST",
    body: form,
  });
  return readReconstructionResponse(response);
}

export async function submitJsonReconstruction(
  file: File,
  options: JsonReconstructionOptions,
): Promise<SessionDocument> {
  let json: string;
  let payload: unknown;
  try {
    json = await file.text();
    payload = JSON.parse(json) as unknown;
  } catch {
    throw new Error("Selected file does not contain valid JSON");
  }

  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new Error("Selected JSON must contain a session object");
  }
  const session = payload as Record<string, unknown>;
  session.reconstructionMethod = options.reconstructionMethod;

  if (options.reconstructionMethod === "patent") {
    const angles = [options.horizontalFrontAngleDeg, options.verticalFrontAngleDeg];
    if (angles.some((angle) => !Number.isFinite(angle) || angle < 0 || angle >= 360)) {
      throw new Error("Patent front angles must be finite values in [0, 360)");
    }
    const views = session.views;
    if (!Array.isArray(views)) {
      throw new Error("Patent JSON must contain XY and XZ views");
    }
    const horizontalView = views.find(
      (view: unknown) => typeof view === "object" && view !== null &&
        !Array.isArray(view) && (view as Record<string, unknown>).plane === "XY",
    );
    const verticalView = views.find(
      (view: unknown) => typeof view === "object" && view !== null &&
        !Array.isArray(view) && (view as Record<string, unknown>).plane === "XZ",
    );
    if (
      typeof horizontalView !== "object" || horizontalView === null || Array.isArray(horizontalView) ||
      typeof verticalView !== "object" || verticalView === null || Array.isArray(verticalView)
    ) {
      throw new Error("Patent JSON must contain XY and XZ views");
    }
    (horizontalView as Record<string, unknown>).frontAngleDeg = options.horizontalFrontAngleDeg;
    (verticalView as Record<string, unknown>).frontAngleDeg = options.verticalFrontAngleDeg;
  }

  const response = await fetch("/api/reconstruction/from-json", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return readReconstructionResponse(response);
}

async function readReconstructionResponse(response: Response): Promise<SessionDocument> {
  if (!response.ok) {
    let message = `Reconstruction request failed: ${response.status}`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // Keep the status-based message when the server did not return JSON.
    }
    throw new Error(message);
  }

  const document = (await response.json()) as SessionDocument;
  if (!document.pattern3d) {
    throw new Error("Reconstruction response did not contain pattern3d");
  }
  validatePattern3d(document.pattern3d);
  return document;
}
