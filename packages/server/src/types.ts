import type { SessionDocument } from "schema";

export interface ProcessLimits {
  uploadBytes: number;
  pythonOutputBytes: number;
  pythonTimeoutMs: number;
}

interface PythonRequestBase {
  antennaType?: string;
  polarization?: string;
  angularStepDeg: 1 | 0.5 | 0.2;
  outputDir?: string;
}

export type PythonRequest = PythonRequestBase & (
  | {
      reconstructionMethod: "revolution";
      plane: "XZ" | "YZ";
      imagePath: string;
      provider: string;
      extractedSession?: never;
    }
  | {
      reconstructionMethod: "revolution";
      plane: "XZ" | "YZ";
      extractedSession: SessionDocument;
      imagePath?: never;
      provider?: never;
    }
  | {
      reconstructionMethod: "patent";
      plane: "XZ";
      extractedSession: SessionDocument;
      imagePath?: never;
      xyImagePath?: never;
      xzImagePath?: never;
      provider?: never;
    }
  | {
      reconstructionMethod: "patent";
      plane: "XZ";
      xyImagePath: string;
      xzImagePath: string;
      provider: string;
      horizontalFrontAngleDeg: number;
      verticalFrontAngleDeg: number;
      extractedSession?: never;
      imagePath?: never;
    }
);

export interface PythonRunnerOptions {
  pythonExecutable: string;
  pythonEntryPoint: string;
  timeoutMs: number;
  maxOutputBytes: number;
  cwd?: string;
}

export type PythonSessionResult = SessionDocument;

export interface AppOptions {
  pythonExecutable: string;
  pythonEntryPoint: string;
  pythonWorkingDirectory?: string;
  sessionsDirectory: string;
  temporaryDirectory: string;
  enableJsonReconstruction?: boolean;
  limits: ProcessLimits;
}
