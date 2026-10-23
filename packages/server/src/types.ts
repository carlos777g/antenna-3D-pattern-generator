export interface ProcessLimits {
  uploadBytes: number;
  pythonOutputBytes: number;
  pythonTimeoutMs: number;
}

export interface AppOptions {
  pythonExecutable: string;
  pythonEntryPoint: string;
  sessionsDirectory: string;
  temporaryDirectory: string;
  limits: ProcessLimits;
}
