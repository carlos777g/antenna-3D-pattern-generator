import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { createApp } from "./app.js";

const serverSourceDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(serverSourceDirectory, "../../..");
const reconstructionService = join(repositoryRoot, "python", "reconstruction-service");
const sessionsDirectory = join(repositoryRoot, "data", "sessions");
const temporaryDirectory = process.env.RECONSTRUCTION_TEMP_DIRECTORY ?? "/tmp/antenna-reconstruction";
const port = Number(process.env.PORT ?? "3001");

await mkdir(sessionsDirectory, { recursive: true });
await mkdir(temporaryDirectory, { recursive: true });

const app = createApp({
  pythonExecutable: process.env.PYTHON_EXECUTABLE ?? "python",
  pythonEntryPoint: process.env.PYTHON_ENTRYPOINT ?? join(reconstructionService, "main.py"),
  pythonWorkingDirectory: process.env.PYTHON_WORKING_DIRECTORY ?? reconstructionService,
  sessionsDirectory,
  temporaryDirectory,
  enableJsonReconstruction: process.env.ENABLE_JSON_RECONSTRUCTION === "true",
  limits: {
    uploadBytes: Number(process.env.UPLOAD_LIMIT_BYTES ?? 10 * 1024 * 1024),
    pythonOutputBytes: Number(process.env.PYTHON_OUTPUT_LIMIT_BYTES ?? 32 * 1024 * 1024),
    pythonTimeoutMs: Number(process.env.PYTHON_TIMEOUT_MS ?? 120_000),
  },
});

app.listen(port, () => {
  console.log(`Reconstruction API listening on http://localhost:${port}`);
});
