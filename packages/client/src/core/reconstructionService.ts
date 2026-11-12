import { validatePattern3d, type Plane, type SessionDocument } from "schema";

export const ANGULAR_STEP_OPTIONS = [1, 0.5, 0.2] as const;
export type AngularStepDeg = (typeof ANGULAR_STEP_OPTIONS)[number];

export interface ReconstructionInput {
  image: File;
  provider: string;
  antennaType: string;
  polarization: string;
  plane: Extract<Plane, "XZ" | "YZ">;
  reconstructionMethod: "revolution";
  angularStepDeg: AngularStepDeg;
}

export async function submitReconstruction(
  input: ReconstructionInput,
): Promise<SessionDocument> {
  const form = new FormData();
  form.append("image", input.image);
  form.append("provider", input.provider);
  form.append("antennaType", input.antennaType);
  form.append("polarization", input.polarization);
  form.append("plane", input.plane);
  form.append("reconstructionMethod", input.reconstructionMethod);
  form.append("angularStepDeg", String(input.angularStepDeg));

  const response = await fetch("/api/reconstruction", {
    method: "POST",
    body: form,
  });
  return readReconstructionResponse(response);
}

export async function submitJsonReconstruction(file: File): Promise<SessionDocument> {
  let json: string;
  try {
    json = await file.text();
    JSON.parse(json);
  } catch {
    throw new Error("Selected file does not contain valid JSON");
  }

  const response = await fetch("/api/reconstruction/from-json", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: json,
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
