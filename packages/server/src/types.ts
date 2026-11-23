import type { SessionDocument } from "schema";

export interface ProcessLimits {
  uploadBytes: number;
  pythonOutputBytes: number;
  pythonTimeoutMs: number;
}

interface PythonRequestBase {
  antennaType?: string;
  polarization?: string;
  plane: "XZ" | "YZ";
  angularStepDeg: 1 | 0.5 | 0.2;
  outputDir?: string;
}

export type PythonRequest = PythonRequestBase & (
  | {
      reconstructionMethod: "revolution";
      imagePath: string;
      provider: string;
      extractedSession?: never;
    }
  | {
      reconstructionMethod: "revolution" | "patent";
      extractedSession: SessionDocument;
      imagePath?: never;
      provider?: never;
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
