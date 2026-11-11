import type { SessionDocument } from "schema";

export interface ProcessLimits {
  uploadBytes: number;
  pythonOutputBytes: number;
  pythonTimeoutMs: number;
}

export interface PythonRequest {
  imagePath: string;
  provider: string;
  antennaType?: string;
  polarization?: string;
  plane: "XZ" | "YZ";
  reconstructionMethod: "revolution";
  angularStepDeg: 1 | 0.5 | 0.2;
  outputDir?: string;
  [key: string]: unknown;
}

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
  limits: ProcessLimits;
}
